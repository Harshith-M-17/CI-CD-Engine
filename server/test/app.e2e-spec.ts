import { createHmac } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { BUILD_QUEUE } from './../src/queue/queue.constants';
import { Model, Types } from 'mongoose';
import request from 'supertest';
import { io, Socket } from 'socket.io-client';
import { EventsPublisher } from './../src/events/events.publisher';
import { AppModule } from './../src/app.module';
import { configureApp } from './../src/app.setup';
import { Build } from './../src/builds/schemas/build.schema';
import { User } from './../src/auth/schemas/user.schema';
import { Session } from './../src/auth/schemas/session.schema';
import { Project } from './../src/projects/schemas/project.schema';
import { BuildStatus } from './../src/common/enums/build-status.enum';

const run = Date.now();
const alice = { email: `alice-${run}@e2e.test`, password: 'alice-password-123' };
const bob = { email: `bob-${run}@e2e.test`, password: 'bob-password-123' };

/** The df_refresh cookie from a response, as "name=value" for the Cookie header */
const refreshCookie = (res: request.Response) =>
  ([].concat(res.headers['set-cookie'] ?? []) as string[])
    .find((c) => c.startsWith('df_refresh='))
    ?.split(';')[0];

describe('DeployForge API (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication['getHttpServer']>;
  let aliceToken: string;
  let bobToken: string;
  let aliceId: string;
  let bobId: string;

  beforeAll(async () => {
    // Dedicated database: tests must never read, modify or "reconcile" dev data
    process.env.MONGO_DB_NAME = 'deployforge_e2e';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.listen(0); // a real port: Socket.IO clients connect to it
    http = app.getHttpServer();

    const a = await request(http).post('/api/auth/register').send(alice).expect(201);
    const b = await request(http).post('/api/auth/register').send(bob).expect(201);
    [aliceToken, aliceId, bobToken, bobId] = [
      a.body.accessToken,
      a.body.user.id,
      b.body.accessToken,
      b.body.user.id,
    ];
  });

  afterAll(async () => {
    const ids = [aliceId, bobId].filter(Boolean);
    await app.get<Model<Build>>(getModelToken(Build.name)).deleteMany({ owner: { $in: ids } });
    await app.get<Model<Session>>(getModelToken(Session.name)).deleteMany({ user: { $in: ids } });
    await app.get<Model<Project>>(getModelToken(Project.name)).deleteMany({ owner: { $in: ids } });
    await app.get<Model<User>>(getModelToken(User.name)).deleteMany({ _id: { $in: ids } });
    await app.close();
  });

  const asAlice = (req: request.Test) => req.set('Authorization', `Bearer ${aliceToken}`);
  const asBob = (req: request.Test) => req.set('Authorization', `Bearer ${bobToken}`);

  describe('authentication', () => {
    it('GET / (health) is public', () => {
      return request(http)
        .get('/')
        .expect(200)
        .expect({ message: 'CI/CD Platform Backend is running!' });
    });

    it('protects every other route by default', async () => {
      await request(http).get('/api/builds').expect(401);
      await request(http).get('/api/builds').set('Authorization', 'Bearer not-a-jwt').expect(401);
      await request(http).post('/api/deployments/507f1f77bcf86cd799439011/stop').expect(401);
    });

    it('GET /api/auth/me returns the user, never the password hash', async () => {
      const res = await asAlice(request(http).get('/api/auth/me')).expect(200);
      expect(res.body).toEqual({ id: aliceId, email: alice.email, name: null });
    });

    it('rejects duplicate emails and weak passwords', async () => {
      await request(http).post('/api/auth/register').send(alice).expect(409);
      await request(http)
        .post('/api/auth/register')
        .send({ email: `x-${run}@e2e.test`, password: 'short' })
        .expect(400);
    });

    it('gives the same answer for a wrong password and an unknown email', async () => {
      const wrong = await request(http)
        .post('/api/auth/login')
        .send({ ...alice, password: 'wrong-password' })
        .expect(401);
      const unknown = await request(http)
        .post('/api/auth/login')
        .send({ email: `nobody-${run}@e2e.test`, password: 'whatever-123' })
        .expect(401);
      expect(wrong.body.message).toBe(unknown.body.message);
    });

    it('sets the refresh token as an httpOnly, SameSite=Strict cookie', async () => {
      const res = await request(http).post('/api/auth/login').send(alice).expect(200);
      const cookie = ([].concat(res.headers['set-cookie']) as string[]).find((c) =>
        c.startsWith('df_refresh='),
      );
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/SameSite=Strict/);
      expect(cookie).toMatch(/Path=\/api\/auth/);
      expect(res.body.refreshToken).toBeUndefined(); // never in the body
    });

    it('rotates refresh tokens and revokes all sessions when an old one is reused', async () => {
      const login = await request(http).post('/api/auth/login').send(bob).expect(200);
      const first = refreshCookie(login);

      const refreshed = await request(http)
        .post('/api/auth/refresh')
        .set('Cookie', first)
        .expect(200);
      const second = refreshCookie(refreshed);
      expect(refreshed.body.accessToken).toBeDefined();
      expect(second).not.toBe(first);

      // Replaying the rotated token looks like theft: it fails, and so does the new one
      await request(http).post('/api/auth/refresh').set('Cookie', first).expect(401);
      await request(http).post('/api/auth/refresh').set('Cookie', second).expect(401);
    });

    it('logout revokes the session', async () => {
      const login = await request(http).post('/api/auth/login').send(alice).expect(200);
      const cookie = refreshCookie(login);
      await request(http).post('/api/auth/logout').set('Cookie', cookie).expect(204);
      await request(http).post('/api/auth/refresh').set('Cookie', cookie).expect(401);
    });
  });

  describe('builds and deployments (authenticated)', () => {
    it('GET /api/builds/:id rejects a malformed id with 400', () => {
      return asAlice(request(http).get('/api/builds/not-an-id')).expect(400);
    });

    it('GET /api/builds/:id returns 404 for an unknown id', () => {
      return asAlice(request(http).get('/api/builds/507f1f77bcf86cd799439011')).expect(404);
    });

    it('POST /api/builds rejects a URL that is not a GitHub repository', () => {
      return asAlice(request(http).post('/api/builds'))
        .send({ repoUrl: 'https://github.com/owner/repo/tree/main; rm -rf /' })
        .expect(400);
    });

    it.each([
      [{ containerPort: 70000 }, /containerPort must not be greater than 65535/],
      [{ nodeVersion: '18' }, /supported LTS versions: 24, 22/],
      [{ startCommand: 'npm start\nUSER root' }, /startCommand must be a single line/],
      [{ runtime: 'python' }, /runtime must be one of/],
      [{ privileged: true }, /property privileged should not exist/],
    ])('POST /api/builds rejects invalid build settings %j', async (config, message) => {
      const res = await asAlice(request(http).post('/api/builds'))
        .send({ repoUrl: 'https://github.com/owner/repo', config })
        .expect(400);
      expect(res.body.message.join(' ')).toMatch(message);
    });

    it('POST /api/builds answers 202 at once and queues a job (no build in the API process)', async () => {
      const started = Date.now();
      const res = await asAlice(request(http).post('/api/builds'))
        .send({ repoUrl: 'https://github.com/owner/repo' })
        .expect(202);
      expect(Date.now() - started).toBeLessThan(2000);
      expect(res.body).toMatchObject({ message: 'Build queued', status: 'queued' });

      // The job ID is the build ID; no worker runs in this test, so it stays waiting
      const queue = app.get<Queue>(getQueueToken(BUILD_QUEUE));
      const job = await queue.getJob(res.body.buildId);
      expect(await job.getState()).toBe('waiting');
      expect(job.data).toMatchObject({
        buildId: res.body.buildId,
        repoUrl: 'https://github.com/owner/repo',
      });
      expect(job.opts).toMatchObject({ attempts: 3 });
      await job.remove();

      const build = await asAlice(request(http).get(`/api/builds/${res.body.buildId}`)).expect(200);
      expect(build.body.build.status).toBe('queued');
    });

    it('POST /api/deployments returns 404 for an unknown build', () => {
      return asAlice(request(http).post('/api/deployments'))
        .send({ buildId: '507f1f77bcf86cd799439011' })
        .expect(404);
    });

    it("hides other users' builds and deployments (404, not 403)", async () => {
      const buildModel = app.get<Model<Build>>(getModelToken(Build.name));
      const build = await buildModel.create({
        owner: aliceId,
        repoUrl: 'https://github.com/owner/repo',
        status: BuildStatus.SUCCESS,
      });
      const id = build._id.toString();

      await asAlice(request(http).get(`/api/builds/${id}`)).expect(200);
      await asBob(request(http).get(`/api/builds/${id}`)).expect(404);
      await asBob(request(http).post('/api/deployments')).send({ buildId: id }).expect(404);
      await asBob(request(http).post(`/api/deployments/${id}/stop`)).expect(404);
      const list = await asBob(request(http).get('/api/builds')).expect(200);
      expect(list.body.builds.map((b) => b._id)).not.toContain(id);

      // The owner gets the real reason: a build from before artifacts existed is not deployable
      const res = await asAlice(request(http).post('/api/deployments'))
        .send({ buildId: id })
        .expect(409);
      expect(res.body.message).toMatch(/no deployable artifact/);
    });
  });

  describe('projects + GitHub webhooks', () => {
    const repoUrl = 'https://github.com/owner/repo';
    const sha = (n: number) => String(n).repeat(40).slice(0, 40);
    let projectId: string;
    let secret: string;

    /** Exactly what GitHub sends: JSON body + HMAC of those bytes */
    const deliver = (
      event: string,
      payload: object,
      { delivery = `d-${Math.random()}`, key = secret, id = projectId } = {},
    ) => {
      const body = JSON.stringify(payload);
      return request(http)
        .post(`/api/webhooks/github/${id}`)
        .set('Content-Type', 'application/json')
        .set('X-GitHub-Event', event)
        .set('X-GitHub-Delivery', delivery)
        .set(
          'X-Hub-Signature-256',
          `sha256=${createHmac('sha256', key).update(body).digest('hex')}`,
        )
        .send(body);
    };
    const push = (after: string, ref = 'refs/heads/main', repo = repoUrl) => ({
      ref,
      after,
      deleted: false,
      repository: { html_url: repo },
      pusher: { name: 'alice' },
      head_commit: { message: 'Add feature\n\nDetails' },
    });

    beforeAll(async () => {
      const res = await asAlice(request(http).post('/api/projects'))
        .send({ name: 'demo', repoUrl, branch: 'main' })
        .expect(201);
      projectId = res.body.project.id;
      secret = res.body.webhook.secret;
      expect(secret).toMatch(/^[0-9a-f]{64}$/);
      expect(res.body.webhook.url).toMatch(new RegExp(`/api/webhooks/github/${projectId}$`));
    });

    afterAll(async () => {
      const queue = app.get<Queue>(getQueueToken(BUILD_QUEUE));
      for (const job of await queue.getJobs(['waiting'])) {
        if (job.data.repoUrl === repoUrl) await job.remove();
      }
    });

    it('never returns the webhook secret after creation, and hides projects from other users', async () => {
      const res = await asAlice(request(http).get(`/api/projects/${projectId}`)).expect(200);
      expect(JSON.stringify(res.body)).not.toContain(secret);
      await asBob(request(http).get(`/api/projects/${projectId}`)).expect(404);
    });

    it('answers GitHub ping', async () => {
      const res = await deliver('ping', { zen: 'Keep it simple' }).expect(202);
      expect(res.body).toEqual({ status: 'ok', message: 'pong' });
    });

    it('rejects forged or misaddressed deliveries with 401', async () => {
      await deliver('push', push(sha(1)), { key: 'wrong-secret' }).expect(401);
      await deliver('push', push(sha(1)), { id: '507f1f77bcf86cd799439011' }).expect(401);
      await request(http)
        .post(`/api/webhooks/github/${projectId}`)
        .set('Content-Type', 'application/json')
        .set('X-GitHub-Event', 'push')
        .send(push(sha(1)))
        .expect(401); // no signature at all
    });

    it('requires JSON deliveries', async () => {
      await request(http)
        .post(`/api/webhooks/github/${projectId}`)
        .set('Content-Type', 'application/x-www-form-urlencoded')
        .send('payload=%7B%7D')
        .expect(415);
    });

    it('ignores other branches and refuses other repositories', async () => {
      const other = await deliver('push', push(sha(1), 'refs/heads/feature')).expect(202);
      expect(other.body.status).toBe('ignored');
      await deliver('push', push(sha(1), 'refs/heads/main', 'https://github.com/evil/repo')).expect(
        400,
      );
    });

    it('queues a build of exactly the pushed commit, recorded as webhook-triggered', async () => {
      const res = await deliver('push', push(sha(2)), { delivery: 'delivery-A' }).expect(202);
      expect(res.body.status).toBe('queued');

      const job = await app.get<Queue>(getQueueToken(BUILD_QUEUE)).getJob(res.body.buildId);
      expect(job.data).toMatchObject({ commitSha: sha(2), branch: 'main' });

      const build = await asAlice(request(http).get(`/api/builds/${res.body.buildId}`)).expect(200);
      expect(build.body.build.trigger).toMatchObject({
        source: 'webhook',
        deliveryId: 'delivery-A',
        commitSha: sha(2),
        pusher: 'alice',
        message: 'Add feature',
      });
      const list = await asAlice(request(http).get(`/api/builds?project=${projectId}`)).expect(200);
      expect(list.body.builds.map((b) => b._id)).toContain(res.body.buildId);
    });

    it('stores the webhook secret encrypted (and signatures still verify)', async () => {
      const raw = await app
        .get<Model<Project>>(getModelToken(Project.name))
        .collection.findOne({ _id: new Types.ObjectId(projectId) });
      expect(raw.webhookSecret.startsWith('v1:')).toBe(true);
      expect(raw.webhookSecret).not.toContain(secret);
      await deliver('ping', {}).expect(202); // signed with the plaintext secret GitHub knows
    });

    describe('environment variables', () => {
      const env = (key: string) => `/api/projects/${projectId}/env/${key}`;

      it('never returns secret values, and stores only ciphertext', async () => {
        await asAlice(request(http).put(env('DATABASE_URL')))
          .send({ value: 'postgres://u:hunter2@db/app', secret: true })
          .expect(200);
        const res = await asAlice(request(http).put(env('LOG_LEVEL')))
          .send({ value: 'debug', secret: false })
          .expect(200);

        expect(res.body.env).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ key: 'DATABASE_URL', secret: true, value: null }),
            expect.objectContaining({ key: 'LOG_LEVEL', secret: false, value: 'debug' }),
          ]),
        );
        const everything = JSON.stringify([
          res.body,
          (await asAlice(request(http).get(`/api/projects/${projectId}`))).body,
          (await asAlice(request(http).get('/api/projects'))).body,
        ]);
        expect(everything).not.toContain('hunter2');

        const raw = await app
          .get<Model<Project>>(getModelToken(Project.name))
          .collection.findOne({ _id: new Types.ObjectId(projectId) });
        expect(JSON.stringify(raw.envVars)).not.toContain('hunter2');
        expect(raw.envVars.every((v) => v.value.startsWith('v1:'))).toBe(true);
      });

      it('replaces a value in place and deletes', async () => {
        await asAlice(request(http).put(env('LOG_LEVEL')))
          .send({ value: 'info', secret: false })
          .expect(200);
        const res = await asAlice(request(http).delete(env('DATABASE_URL'))).expect(200);
        expect(res.body.env).toEqual([
          expect.objectContaining({ key: 'LOG_LEVEL', value: 'info' }),
        ]);
      });

      it.each([
        ['1BAD', { value: 'x' }],
        ['PORT', { value: '9999' }],
        ['MULTI', { value: 'line1\nINJECTED=1' }],
      ])('rejects %s', async (key, body) => {
        await asAlice(request(http).put(env(key)))
          .send(body)
          .expect(400);
      });

      it("hides a project's variables from other users", async () => {
        await asBob(request(http).get(`/api/projects/${projectId}/env`)).expect(404);
        await asBob(request(http).put(env('X')))
          .send({ value: 'y' })
          .expect(404);
      });

      it('validates health check settings', async () => {
        await asAlice(request(http).patch(`/api/projects/${projectId}`))
          .send({ healthCheckPath: '/health', startupTimeoutSeconds: 30 })
          .expect(200);
        await asAlice(request(http).patch(`/api/projects/${projectId}`))
          .send({ healthCheckPath: 'health' })
          .expect(400);
        await asAlice(request(http).patch(`/api/projects/${projectId}`))
          .send({ startupTimeoutSeconds: 1 })
          .expect(400);
      });
    });

    it('deduplicates: same commit → skipped, same delivery ID → duplicate', async () => {
      const sameCommit = await deliver('push', push(sha(2)), { delivery: 'delivery-B' }).expect(
        202,
      );
      expect(sameCommit.body.status).toBe('skipped');

      const redelivery = await deliver('push', push(sha(3)), { delivery: 'delivery-A' }).expect(
        202,
      );
      expect(redelivery.body.status).toBe('duplicate');
    });
  });

  describe('real-time updates (Socket.IO)', () => {
    const url = () => `http://localhost:${http.address().port}`;
    const sockets: Socket[] = [];
    const connect = (token?: string) => {
      const socket = io(url(), {
        auth: token ? { token } : {},
        transports: ['websocket'],
        reconnection: false,
      });
      sockets.push(socket);
      return socket;
    };
    const connected = (socket: Socket) =>
      new Promise<void>((resolve, reject) => {
        socket.on('connect', () => resolve());
        socket.on('connect_error', reject);
      });
    const next = <T>(socket: Socket, event: string, match: (data: T) => boolean = () => true) =>
      new Promise<T>((resolve) => socket.on(event, (data: T) => match(data) && resolve(data)));

    afterAll(() => sockets.forEach((s) => s.close()));

    it('refuses sockets without a valid access token', async () => {
      await expect(connected(connect())).rejects.toThrow('unauthorized');
      await expect(connected(connect('not-a-jwt'))).rejects.toThrow('unauthorized');
    });

    it("pushes a user's build status to that user, and log lines only to subscribed owners", async () => {
      const aliceSocket = connect(aliceToken);
      const bobSocket = connect(bobToken);
      await Promise.all([connected(aliceSocket), connected(bobSocket)]);

      // Status: creating a build publishes "queued" to Alice's user room
      const queuedEvent = next<{ buildId: string; status: string }>(aliceSocket, 'build');
      const res = await asAlice(request(http).post('/api/builds'))
        .send({ repoUrl: 'https://github.com/owner/repo' })
        .expect(202);
      const buildId = res.body.buildId;
      expect(await queuedEvent).toMatchObject({ buildId, status: 'queued' });
      await app
        .get<Queue>(getQueueToken(BUILD_QUEUE))
        .getJob(buildId)
        .then((job) => job.remove());

      // Rooms: only the owner may subscribe to a build's live logs
      expect(await bobSocket.emitWithAck('subscribe', { buildId })).toEqual({
        ok: false,
        error: 'Build not found',
      });
      expect(await aliceSocket.emitWithAck('subscribe', { buildId })).toEqual({ ok: true });

      const bobGotLog = jest.fn();
      bobSocket.on('log', bobGotLog);
      const logEvent = next<{ chunk: string }>(aliceSocket, 'log');
      const stream = app.get(EventsPublisher).logStream({ id: buildId, owner: aliceId } as never);
      stream.write('Step 3/7 : RUN npm ci\n');
      await stream.flush();

      expect(await logEvent).toEqual({ buildId, chunk: 'Step 3/7 : RUN npm ci\n' });
      await new Promise((r) => setTimeout(r, 200));
      expect(bobGotLog).not.toHaveBeenCalled();
    });
  });
});
