import { DeploymentHistoryService } from './deployment-history.service';
import { FINAL_RECORD_STATUSES } from './schemas/deployment.schema';

describe('DeploymentHistoryService', () => {
  const deploymentModel = {
    create: jest.fn(),
    updateOne: jest.fn(),
    updateMany: jest.fn(),
    findById: jest.fn(),
  };
  const projectModel = { findOneAndUpdate: jest.fn() };
  const history = new DeploymentHistoryService(deploymentModel as never, projectModel as never);

  beforeEach(() => jest.resetAllMocks());

  it('numbers versions per project with an atomic counter', async () => {
    projectModel.findOneAndUpdate.mockResolvedValue({ deploymentSeq: 4 });
    const build = {
      _id: 'b1',
      owner: 'u1',
      project: 'p1',
      commitSha: 'abc',
      artifact: { imageRef: 'deployforge/o/r:abc-b1', imageId: 'sha256:1' },
      deployInfo: { requestedAt: new Date() },
    };

    await history.create({
      id: 'd1' as never,
      build: build as never,
      kind: 'deploy',
      trigger: 'manual',
    });

    expect(projectModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 'p1' },
      { $inc: { deploymentSeq: 1 } },
      expect.anything(),
    );
    expect(deploymentModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ _id: 'd1', version: 4, imageId: 'sha256:1' }),
    );
  });

  it('mirrors live state but never overwrites a final status', async () => {
    deploymentModel.findById.mockReturnValue({
      select: jest
        .fn()
        .mockResolvedValue({ requestedAt: new Date(Date.now() - 5000), finishedAt: null }),
    });
    await history.syncFromBuild({
      deployInfo: { deploymentId: 'd1', state: 'running', health: null },
    } as never);

    const [filter, update] = deploymentModel.updateOne.mock.calls[0];
    expect(filter).toEqual({ _id: 'd1', status: { $nin: FINAL_RECORD_STATUSES } });
    expect(update.$set).toMatchObject({ status: 'running' });
    expect(update.$set.durationMs).toBeGreaterThanOrEqual(5000);
  });

  it('ignores transitional states (a restart does not make the version "pending")', async () => {
    await history.syncFromBuild({
      deployInfo: { deploymentId: 'd1', state: 'health-checking' },
    } as never);
    expect(deploymentModel.updateOne).not.toHaveBeenCalled();
  });

  it('records why a version stopped being live', async () => {
    await history.markReplaced({ deployInfo: { deploymentId: 'd1' } } as never, 'd2', true);
    expect(deploymentModel.updateOne).toHaveBeenCalledWith(
      { _id: 'd1', status: { $nin: FINAL_RECORD_STATUSES } },
      { $set: { status: 'rolled-back', replacedBy: 'd2' } },
    );
  });
});
