import { UnrecoverableError } from 'bullmq';
import { DeploymentProcessor } from './deployment.processor';
import { DeploymentSyncService } from '../deployments/deployment-sync.service';

const BUILD_ID = '6ac48e22dda317540b5ba49e';
const IMAGE_ID = 'sha256:1111111111111111111111111111111111111111111111111111111111111111';
const IMAGE_REF = `deployforge/owner/repo:abc1234-${BUILD_ID}`;
const JOB_ID = `${BUILD_ID}-deploy-1`;

const claimedBuild = (deployInfo: Record<string, unknown> = {}) => ({
  id: BUILD_ID,
  commitSha: 'abc1234def',
  logs: '',
  artifact: { status: 'available', imageRef: IMAGE_REF, imageId: IMAGE_ID },
  config: { containerPort: 8080 },
  steps: { deploy: { status: 'running', logs: '' } },
  deployInfo: { state: 'created', jobId: JOB_ID, containerId: null, ...deployInfo },
  save: jest.fn().mockResolvedValue(undefined),
});

const job = (action: string, id = JOB_ID) => ({ id, data: { buildId: BUILD_ID, action } }) as never;

describe('DeploymentProcessor (worker)', () => {
  const buildModel = { findById: jest.fn() };
  const docker = {
    isDockerAvailable: jest.fn(),
    inspectImage: jest.fn(),
    runContainer: jest.fn(),
    getContainerState: jest.fn(),
    getContainerLogs: jest.fn(),
    buildImage: jest.fn(),
    removeContainerIfExists: jest.fn(),
  };
  let processor: DeploymentProcessor;

  beforeEach(() => {
    jest.resetAllMocks();
    docker.isDockerAvailable.mockResolvedValue(true);
    const sync = new DeploymentSyncService(docker as never, { get: () => '0' } as never);
    processor = new DeploymentProcessor(buildModel as never, docker as never, sync);
  });

  it('runs the tested image ID and never builds an image', async () => {
    const build = claimedBuild();
    buildModel.findById.mockResolvedValue(build);
    docker.inspectImage.mockResolvedValue({ id: IMAGE_ID, sizeBytes: 1 });
    docker.runContainer.mockResolvedValue({
      containerId: 'c1',
      hostPort: '50000',
      url: 'http://localhost:50000',
      portMappings: '',
    });
    docker.getContainerState.mockResolvedValue({ status: 'running', exitCode: 0 });

    await processor.process(job('deploy'));

    expect(docker.runContainer).toHaveBeenCalledWith({
      image: IMAGE_ID,
      containerName: `platform-${BUILD_ID}`,
      containerPort: 8080,
      buildId: BUILD_ID,
    });
    expect(docker.buildImage).not.toHaveBeenCalled();
    expect(build.steps.deploy.status).toBe('success');
    expect(build.deployInfo).toMatchObject({ state: 'running', imageId: IMAGE_ID, jobId: JOB_ID });
  });

  it('fails (without retry or rebuild) when the artifact image is gone', async () => {
    const build = claimedBuild();
    buildModel.findById.mockResolvedValue(build);
    docker.inspectImage.mockResolvedValue(null);

    await expect(processor.process(job('deploy'))).rejects.toThrow(UnrecoverableError);
    expect(docker.runContainer).not.toHaveBeenCalled();
    expect(docker.buildImage).not.toHaveBeenCalled();
    expect(build.artifact.status).toBe('deleted');
    expect(build.deployInfo.state).toBe('failed');
  });

  it('fails the deploy when the app exits right after starting', async () => {
    const build = claimedBuild();
    buildModel.findById.mockResolvedValue(build);
    docker.inspectImage.mockResolvedValue({ id: IMAGE_ID, sizeBytes: 1 });
    docker.runContainer.mockResolvedValue({
      containerId: 'c1',
      hostPort: '1',
      url: 'u',
      portMappings: '',
    });
    docker.getContainerState.mockResolvedValue({ status: 'exited', exitCode: 1 });
    docker.getContainerLogs.mockResolvedValue('Error: Cannot find module "x"');

    await expect(processor.process(job('deploy'))).rejects.toThrow(/Cannot find module/);
    expect(build.steps.deploy.status).toBe('failure');
    expect(build.deployInfo).toMatchObject({ state: 'failed', status: 'exited' });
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
});
