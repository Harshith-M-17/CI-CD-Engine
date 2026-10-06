import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import request from 'supertest';
import { AppModule } from './../src/app.module';
import { configureApp } from './../src/app.setup';
import { Build } from './../src/builds/schemas/build.schema';
import { BuildStatus } from './../src/common/enums/build-status.enum';

describe('DeployForge API (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    // Dedicated database: tests must never read, modify or "reconcile" dev data
    process.env.MONGO_DB_NAME = 'deployforge_e2e';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET / returns the health message', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect({ message: 'CI/CD Platform Backend is running!' });
  });

  it('GET /api/builds/:id rejects a malformed id with 400', () => {
    return request(app.getHttpServer()).get('/api/builds/not-an-id').expect(400);
  });

  it('GET /api/builds/:id returns 404 for an unknown id', () => {
    return request(app.getHttpServer()).get('/api/builds/507f1f77bcf86cd799439011').expect(404);
  });

  it('POST /api/builds rejects a URL that is not a GitHub repository', () => {
    return request(app.getHttpServer())
      .post('/api/builds')
      .send({ repoUrl: 'https://github.com/owner/repo/tree/main; rm -rf /' })
      .expect(400);
  });

  it('POST /api/deployments returns 404 for an unknown build', () => {
    return request(app.getHttpServer())
      .post('/api/deployments')
      .send({ buildId: '507f1f77bcf86cd799439011' })
      .expect(404);
  });

  it('POST /api/deployments refuses a successful build that has no artifact (no rebuild)', async () => {
    // e.g. a build that succeeded before artifacts existed
    const buildModel = app.get<Model<Build>>(getModelToken(Build.name));
    const legacy = await buildModel.create({
      repoUrl: 'https://github.com/owner/repo',
      status: BuildStatus.SUCCESS,
    });

    try {
      const res = await request(app.getHttpServer())
        .post('/api/deployments')
        .send({ buildId: legacy._id.toString() })
        .expect(409);
      expect(res.body.message).toMatch(/no deployable artifact/);
    } finally {
      await buildModel.deleteOne({ _id: legacy._id });
    }
  });
});
