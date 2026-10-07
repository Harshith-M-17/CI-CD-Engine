import { randomBytes } from 'crypto';
import { UnrecoverableError } from 'bullmq';
import { DeploymentProcessor } from './deployment.processor';
import { DeploymentSyncService } from '../deployments/deployment-sync.service';
import { SecretBoxService } from '../common/crypto/secret-box.service';
import { envContext } from '../projects/projects.service';

const history = {
  create: jest.fn(),
  syncFromBuild: jest.fn(),
  markReplaced: jest.fn(),
  replaceOtherVersionsOfBuild: jest.fn(),
  markFailed: jest.fn(),
  kindOf: jest.fn(),
};

const BUILD_ID = '6ac48e22dda317540b5ba49e';
const PROJECT_ID = '6ac48e22dda317540b5ba111';
const IMAGE_ID = 'sha256:1111111111111111111111111111111111111111111111111111111111111111';
const IMAGE_REF = `deployforge/owner/repo:abc1234-${BUILD_ID}`;
const JOB_ID = `${BUILD_ID}-deploy-1`;
const DB_URL = 'postgres://app:hunter2-very-secret@db:5432/app';

const secretBox = new SecretBoxService({
  getOrThrow: () => randomBytes(32).toString('base64'),
} as never);
const project = {
  id: PROJECT_ID,
  healthCheckPath: '/health',
  startupTimeoutSeconds: 30,
  envVars: [
    {
      key: 'DATABASE_URL',
      value: secretBox.encrypt(DB_URL, envContext(PROJECT_ID, 'DATABASE_URL')),
      secret: true,
    },
    {
      key: 'LOG_LEVEL',
      value: secretBox.encrypt('debug', envContext(PROJECT_ID, 'LOG_LEVEL')),
      secret: false,
    },
  ],
};

const events = {
  publishBuild: jest.fn(),
  logStream: () => ({ write: () => undefined, flush: async () => undefined }),
};

const claimedBuild = (deployInfo: Record<string, unknown> = {}, withProject = true) => ({
  id: BUILD_ID,
  _id: BUILD_ID,
  project: withProject ? PROJECT_ID : null,
  commitSha: 'abc1234def',
  logs: '',
  artifact: { status: 'available', imageRef: IMAGE_REF, imageId: IMAGE_ID },
  config: { containerPort: 8080 },
  steps: { deploy: { status: 'running', logs: '' } },
  deployInfo: { state: 'created', jobId: JOB_ID, containerId: null, ...deployInfo } as Record<
    string,
    any
  >,
  save: jest.fn().mockResolvedValue(undefined),
});

const job = (action: string, id = JOB_ID) => ({ id, data: { buildId: BUILD_ID, action } }) as never;
const healthy = {
  healthy: true,
  path: '/health',
  httpStatus: 200,
  latencyMs: 12,
  attempts: 3,
  error: null,
  exited: false,
};

describe('DeploymentProcessor (worker)', () => {
  const buildModel = { findById: jest.fn(), find: jest.fn() };
  const projectModel = { findById: jest.fn() };
  const health = { waitUntilHealthy: jest.fn() };
  const docker = {
    isDockerAvailable: jest.fn(),
    inspectImage: jest.fn(),
    runContainer: jest.fn(),
    getContainerState: jest.fn(),
    getContainerLogs: jest.fn(),
    buildImage: jest.fn(),
    stopContainer: jest.fn(),
    removeContainerIfExists: jest.fn(),
  };
  let processor: DeploymentProcessor;

  beforeEach(() => {
    jest.resetAllMocks();
    docker.isDockerAvailable.mockResolvedValue(true);
    docker.inspectImage.mockResolvedValue({ id: IMAGE_ID, sizeBytes: 1 });
    docker.runContainer.mockResolvedValue({
      containerId: 'c-new',
      hostPort: '50000',
      url: 'http://localhost:50000',
      portMappings: '',
    });
    docker.stopContainer.mockResolvedValue(undefined);
    projectModel.findById.mockReturnValue({ select: jest.fn().mockResolvedValue(project) });
    buildModel.find.mockResolvedValue([]);
    const sync = new DeploymentSyncService(docker as never, events as never, history as never);
    processor = new DeploymentProcessor(
      buildModel as never,
      projectModel as never,
      docker as never,
      sync,
      events as never,
      health as never,
      secretBox,
      history as never,
    );
  });

  it('runs the tested image with decrypted env vars, and is running only once healthy', async () => {
    const build = claimedBuild();
    buildModel.findById.mockResolvedValue(build);
    health.waitUntilHealthy.mockResolvedValue(healthy);

    await processor.process(job('deploy'));

    expect(docker.runContainer).toHaveBeenCalledWith(
      expect.objectContaining({
        image: IMAGE_ID,
        containerPort: 8080,
        env: { DATABASE_URL: DB_URL, LOG_LEVEL: 'debug' },
      }),
    );
    expect(docker.buildImage).not.toHaveBeenCalled();
    expect(health.waitUntilHealthy).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: 'http://127.0.0.1:50000',
        path: '/health',
        timeoutMs: 30_000,
      }),
    );
    expect(build.deployInfo).toMatchObject({
      state: 'running',
      envKeys: ['DATABASE_URL', 'LOG_LEVEL'], // names only
      health: { status: 'healthy', httpStatus: 200 },
    });
    expect(JSON.stringify(build.deployInfo)).not.toContain('hunter2');
    expect(events.publishBuild).toHaveBeenCalled();
  });

  it('fails an unhealthy deploy, stops the container, and masks secrets in the output', async () => {
    const build = claimedBuild();
    buildModel.findById.mockResolvedValue(build);
    health.waitUntilHealthy.mockResolvedValue({
      ...healthy,
      healthy: false,
      httpStatus: null,
      error: 'not healthy within 30s (last: ECONNREFUSED)',
    });
    docker.getContainerLogs.mockResolvedValue(`Error: cannot connect to ${DB_URL}`);

    await expect(processor.process(job('deploy'))).rejects.toThrow(UnrecoverableError);

    expect(docker.stopContainer).toHaveBeenCalledWith('c-new', 5);
    expect(build.deployInfo).toMatchObject({ state: 'failed', health: { status: 'unhealthy' } });
    expect(build.deployInfo.error).toContain('Error: cannot connect to [secret]'); // the whole value is the secret
    expect(build.logs).not.toContain('hunter2');
  });

  it('does not stop a container that already exited', async () => {
    buildModel.findById.mockResolvedValue(claimedBuild());
    health.waitUntilHealthy.mockResolvedValue({
      ...healthy,
      healthy: false,
      exited: true,
      error: 'the container exited (exit code 1)',
    });
    docker.getContainerLogs.mockResolvedValue('Error: Cannot find module "x"');

    await expect(processor.process(job('deploy'))).rejects.toThrow(/Cannot find module/);
    expect(docker.stopContainer).not.toHaveBeenCalled();
  });

  it('uses defaults for builds without a project', async () => {
    const build = claimedBuild({}, false);
    buildModel.findById.mockResolvedValue(build);
    health.waitUntilHealthy.mockResolvedValue({ ...healthy, path: '/' });

    await processor.process(job('deploy'));

    expect(docker.runContainer).toHaveBeenCalledWith(expect.objectContaining({ env: {} }));
    expect(health.waitUntilHealthy).toHaveBeenCalledWith(
      expect.objectContaining({ path: null, timeoutMs: 60_000 }),
    );
  });

  it('fails (without retry or rebuild) when the artifact image is gone', async () => {
    const build = claimedBuild();
    buildModel.findById.mockResolvedValue(build);
    docker.inspectImage.mockResolvedValue(null);

    await expect(processor.process(job('deploy'))).rejects.toThrow(UnrecoverableError);
    expect(docker.runContainer).not.toHaveBeenCalled();
    expect(build.artifact.status).toBe('deleted');
  });

  it('ignores a stale job that is not the one recorded by the claim', async () => {
    buildModel.findById.mockResolvedValue(claimedBuild({ jobId: 'a-newer-job' }));
    await processor.process(job('deploy'));
    expect(docker.runContainer).not.toHaveBeenCalled();
  });

  it('delete removes the container but keeps the artifact', async () => {
    const build = claimedBuild({ state: 'stopping', containerId: 'c1' });
    buildModel.findById.mockResolvedValue(build);

    await processor.process(job('delete'));

    expect(docker.removeContainerIfExists).toHaveBeenCalledWith('c1');
    expect(build.deployInfo).toMatchObject({ state: 'deleted', containerId: null, url: null });
    expect(build.artifact.status).toBe('available');
  });

  describe('one live deployment per project', () => {
    const other = (state: string, requestedAt: number) => ({
      id: `b-${requestedAt}`,
      logs: '',
      deployInfo: { state, containerId: `c-${requestedAt}`, requestedAt: new Date(requestedAt) },
      save: jest.fn().mockResolvedValue(undefined),
    });

    beforeEach(() => health.waitUntilHealthy.mockResolvedValue(healthy));

    it('retires the previous deployment only after the new one is healthy', async () => {
      const build = claimedBuild({ requestedAt: new Date(2000), deploymentId: 'v-new' });
      const old = other('running', 1000);
      buildModel.findById.mockResolvedValue(build);
      buildModel.find.mockResolvedValue([old]);

      await processor.process(job('deploy'));

      expect(docker.removeContainerIfExists).toHaveBeenCalledWith('c-1000');
      expect(old.deployInfo).toMatchObject({ state: 'deleted', containerId: null });
      expect(build.deployInfo.state).toBe('running');
      expect(history.markReplaced).toHaveBeenCalledWith(old, 'v-new', false); // superseded
    });

    it('marks the replaced version rolled-back when the new one is a rollback', async () => {
      const build = claimedBuild({ requestedAt: new Date(2000), deploymentId: 'v-new' });
      const old = other('running', 1000);
      buildModel.findById.mockResolvedValue(build);
      buildModel.find.mockResolvedValue([old]);
      history.kindOf.mockResolvedValue('rollback');

      await processor.process(job('deploy'));

      expect(history.markReplaced).toHaveBeenCalledWith(old, 'v-new', true);
      expect(docker.buildImage).not.toHaveBeenCalled(); // a rollback never builds
    });

    it('steps aside when a newer deploy of the project was requested', async () => {
      const build = claimedBuild({ requestedAt: new Date(2000) });
      buildModel.findById.mockResolvedValue(build);
      buildModel.find.mockResolvedValue([other('starting', 3000)]);

      await processor.process(job('deploy'));

      expect(docker.removeContainerIfExists).toHaveBeenCalledWith('c-new');
      expect(build.deployInfo.state).toBe('deleted');
    });
  });
});
