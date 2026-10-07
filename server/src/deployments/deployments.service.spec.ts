import { ServiceUnavailableException } from '@nestjs/common';
import { DeploymentsService, LIFECYCLE } from './deployments.service';
import { DeploymentSyncService } from './deployment-sync.service';
import { TRANSITIONAL_STATES } from '../common/enums/deployment-state.enum';

const history = {
  create: jest.fn(),
  syncFromBuild: jest.fn(),
  markReplaced: jest.fn(),
  replaceOtherVersionsOfBuild: jest.fn(),
  markFailed: jest.fn(),
  kindOf: jest.fn(),
};

const events = {
  publishBuild: jest.fn(),
  logStream: () => ({ write: () => undefined, flush: async () => undefined }),
};

const BUILD_ID = '6ac48e22dda317540b5ba49e';
const OWNER = '6ac48e22dda317540b5ba000';

const doc = (state: string | null, containerId: string | null = 'container1') => ({
  _id: BUILD_ID,
  id: BUILD_ID,
  logs: '',
  steps: { deploy: { status: 'running', logs: '' } },
  deployInfo: { state, containerId, status: null, error: null, jobId: null },
  save: jest.fn().mockResolvedValue(undefined),
});

describe('deployment lifecycle state machine', () => {
  it('never starts an action from a transitional state, and always passes through one', () => {
    for (const rule of Object.values(LIFECYCLE)) {
      expect(TRANSITIONAL_STATES).toContain(rule.via);
      for (const state of rule.from) {
        expect(TRANSITIONAL_STATES).not.toContain(state);
      }
    }
  });
});

describe('DeploymentsService (API: claim + enqueue)', () => {
  const buildModel = { findOneAndUpdate: jest.fn(), findOne: jest.fn() };
  const queue = { add: jest.fn() };
  const docker = { getContainerState: jest.fn() };
  let service: DeploymentsService;

  beforeEach(() => {
    jest.resetAllMocks();
    history.create.mockResolvedValue({ version: 7 });
    const sync = new DeploymentSyncService(docker as never, events as never, history as never);
    service = new DeploymentsService(
      buildModel as never,
      queue as never,
      docker as never,
      sync,
      events as never,
      history as never,
    );
  });

  it('claims the build and queues a deploy job instead of running Docker in the request', async () => {
    buildModel.findOneAndUpdate.mockResolvedValue(doc('created', null));
    queue.add.mockResolvedValue({});

    const result = await service.create({ buildId: BUILD_ID }, OWNER);

    const [filter, update] = buildModel.findOneAndUpdate.mock.calls[0];
    expect(filter).toMatchObject({ _id: BUILD_ID, owner: OWNER, 'artifact.status': 'available' });
    const jobId = update.$set['deployInfo.jobId'];
    expect(queue.add).toHaveBeenCalledWith(
      'deploy',
      { buildId: BUILD_ID, action: 'deploy' },
      expect.objectContaining({ jobId, attempts: 1 }),
    );
    expect(result).toMatchObject({ changed: true, state: 'created', jobId, version: 7 });
    // The version record gets the ID written into the build by the same atomic claim
    const deploymentId = update.$set['deployInfo.deploymentId'];
    expect(history.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: deploymentId, kind: 'deploy', trigger: 'manual' }),
    );
    expect(result.deploymentId).toBe(deploymentId);
  });

  it('releases the claim and answers 503 when the queue is down', async () => {
    const claimed = doc('created', null);
    buildModel.findOneAndUpdate.mockResolvedValue(claimed);
    queue.add.mockRejectedValue(new Error('Stream not writeable'));

    await expect(service.create({ buildId: BUILD_ID }, OWNER)).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(claimed.deployInfo.state).toBe('failed');
    expect(claimed.steps.deploy.status).toBe('failure');
    expect(history.markFailed).toHaveBeenCalled(); // the version is recorded as failed, not left pending
  });

  it('queues a stop for a running deployment', async () => {
    buildModel.findOne.mockResolvedValue(doc('running'));
    docker.getContainerState.mockResolvedValue({ status: 'running', exitCode: 0 });
    buildModel.findOneAndUpdate.mockResolvedValue(doc('stopping'));
    queue.add.mockResolvedValue({});

    const result = await service.stop(BUILD_ID, OWNER);

    expect(queue.add).toHaveBeenCalledWith(
      'stop',
      { buildId: BUILD_ID, action: 'stop' },
      expect.anything(),
    );
    expect(result).toMatchObject({ changed: true, state: 'stopping' });
  });

  it('treats stopping a stopped deployment as a no-op (idempotent)', async () => {
    buildModel.findOne.mockResolvedValue(doc('stopped'));
    docker.getContainerState.mockResolvedValue({ status: 'exited', exitCode: 0 });

    const result = await service.stop(BUILD_ID, OWNER);

    expect(result).toMatchObject({ changed: false, state: 'stopped' });
    expect(buildModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('refuses an action while another one is in flight (409)', async () => {
    buildModel.findOne
      .mockResolvedValueOnce(doc('stopping'))
      .mockReturnValueOnce({ select: jest.fn().mockResolvedValue(doc('stopping')) });
    buildModel.findOneAndUpdate.mockResolvedValue(null);

    await expect(service.start(BUILD_ID, OWNER)).rejects.toThrow(/stopping; try again/);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('detects a crashed container (drift) before acting', async () => {
    const current = doc('running');
    buildModel.findOne.mockReturnValueOnce(current).mockReturnValueOnce({
      select: jest.fn().mockResolvedValue({ deployInfo: { state: 'failed' } }),
    });
    docker.getContainerState.mockResolvedValue({ status: 'exited', exitCode: 137 });
    buildModel.findOneAndUpdate.mockResolvedValue(null);

    await expect(service.stop(BUILD_ID, OWNER)).rejects.toThrow(
      /Cannot stop a deployment that is failed/,
    );
    expect(current.deployInfo).toMatchObject({ state: 'failed', status: 'exited' });
    expect(current.deployInfo.error).toMatch(/exit code 137/);
  });

  it('treats deleting a deleted deployment as a no-op (idempotent)', async () => {
    buildModel.findOne.mockResolvedValue(doc('deleted', null));

    const result = await service.remove(BUILD_ID, OWNER);

    expect(result).toMatchObject({ changed: false, state: 'deleted' });
    expect(queue.add).not.toHaveBeenCalled();
  });
});
