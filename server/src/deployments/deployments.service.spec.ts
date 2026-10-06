import { ConflictException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { DeploymentsService, LIFECYCLE } from './deployments.service';
import { TRANSITIONAL_STATES } from '../common/enums/deployment-state.enum';
import { Build } from '../builds/schemas/build.schema';
import { DockerService } from '../common/services/docker.service';

const BUILD_ID = '6ac48e22dda317540b5ba49e';
const OWNER = '6ac48e22dda317540b5ba000';
const IMAGE_ID = 'sha256:1111111111111111111111111111111111111111111111111111111111111111';
const IMAGE_REF = `deployforge/owner/repo:abc1234-${BUILD_ID}`;

/** A claimed build as returned by findOneAndUpdate */
function claimedBuild() {
  return {
    _id: BUILD_ID,
    commitSha: 'abc1234def',
    logs: '',
    artifact: { status: 'available', imageRef: IMAGE_REF, imageId: IMAGE_ID },
    config: { containerPort: 8080 },
    steps: { deploy: { status: 'running', logs: '' } },
    deployInfo: {},
    save: jest.fn().mockResolvedValue(undefined),
  };
}

describe('DeploymentsService.create', () => {
  let service: DeploymentsService;
  const buildModel = { findOneAndUpdate: jest.fn(), findOne: jest.fn(), updateMany: jest.fn() };
  const dockerService = {
    isDockerAvailable: jest.fn(),
    inspectImage: jest.fn(),
    runContainer: jest.fn(),
    getContainerState: jest.fn(),
    getContainerLogs: jest.fn(),
    buildImage: jest.fn(),
    stopContainer: jest.fn(),
    startContainer: jest.fn(),
    restartContainer: jest.fn(),
    removeContainerIfExists: jest.fn(),
  };
  const runningContainer = {
    containerId: 'container1',
    hostPort: '50000',
    url: 'http://localhost:50000',
    portMappings: '',
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    dockerService.isDockerAvailable.mockResolvedValue(true);

    const moduleRef = await Test.createTestingModule({
      providers: [
        DeploymentsService,
        { provide: getModelToken(Build.name), useValue: buildModel },
        { provide: DockerService, useValue: dockerService },
        // No startup wait in unit tests
        { provide: ConfigService, useValue: { get: () => '0' } },
      ],
    }).compile();
    service = moduleRef.get(DeploymentsService);
  });

  it('runs the tested image ID and never builds an image', async () => {
    const build = claimedBuild();
    buildModel.findOneAndUpdate.mockResolvedValue(build);
    dockerService.inspectImage.mockResolvedValue({ id: IMAGE_ID, sizeBytes: 1 });
    dockerService.runContainer.mockResolvedValue(runningContainer);
    dockerService.getContainerState.mockResolvedValue({ status: 'running', exitCode: 0 });

    const result = await service.create({ buildId: BUILD_ID }, OWNER);

    expect(dockerService.runContainer).toHaveBeenCalledWith({
      image: IMAGE_ID,
      containerName: `platform-${BUILD_ID}`,
      containerPort: 8080, // from the build's stored config
      buildId: BUILD_ID,
    });
    expect(dockerService.buildImage).not.toHaveBeenCalled();
    expect(result).toMatchObject({ imageRef: IMAGE_REF, imageId: IMAGE_ID });
    expect(build.steps.deploy.status).toBe('success');
    expect(build.deployInfo).toMatchObject({
      imageId: IMAGE_ID,
      commitSha: 'abc1234def',
      containerPort: 8080,
      status: 'running',
    });
  });

  it('fails the deploy when the app exits right after starting', async () => {
    const build = claimedBuild();
    buildModel.findOneAndUpdate.mockResolvedValue(build);
    dockerService.inspectImage.mockResolvedValue({ id: IMAGE_ID, sizeBytes: 1 });
    dockerService.runContainer.mockResolvedValue(runningContainer);
    dockerService.getContainerState.mockResolvedValue({ status: 'exited', exitCode: 1 });
    dockerService.getContainerLogs.mockResolvedValue('Error: Cannot find module "x"\n');

    const error = await service.create({ buildId: BUILD_ID }, OWNER).catch((e) => e);

    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect(error.message).toMatch(/exit code 1/);
    expect(error.message).toMatch(/Cannot find module/);
    expect(build.steps.deploy.status).toBe('failure');
    expect(build.deployInfo).toMatchObject({ status: 'exited' });
  });

  it('refuses to deploy (and never rebuilds) when the artifact image is gone', async () => {
    const build = claimedBuild();
    buildModel.findOneAndUpdate.mockResolvedValue(build);
    dockerService.inspectImage.mockResolvedValue(null);

    await expect(service.create({ buildId: BUILD_ID }, OWNER)).rejects.toThrow(ConflictException);

    expect(dockerService.runContainer).not.toHaveBeenCalled();
    expect(dockerService.buildImage).not.toHaveBeenCalled();
    expect(build.artifact.status).toBe('deleted');
    expect(build.steps.deploy.status).toBe('failure');
  });

  it('explains when a successful build has no deployable artifact', async () => {
    buildModel.findOneAndUpdate.mockResolvedValue(null);
    buildModel.findOne.mockReturnValue({
      select: jest.fn().mockResolvedValue({
        status: 'success',
        artifact: { status: 'pending' },
        steps: { deploy: { status: 'pending' } },
      }),
    });

    await expect(service.create({ buildId: BUILD_ID }, OWNER)).rejects.toThrow(
      /no deployable artifact \(artifact status: pending\)/,
    );
  });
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

describe('DeploymentsService lifecycle actions', () => {
  let service: DeploymentsService;
  const buildModel = { findOneAndUpdate: jest.fn(), findOne: jest.fn(), updateMany: jest.fn() };
  const dockerService = {
    getContainerState: jest.fn(),
    getContainerLogs: jest.fn(),
    stopContainer: jest.fn(),
    startContainer: jest.fn(),
    restartContainer: jest.fn(),
    removeContainerIfExists: jest.fn(),
  };
  const deployment = (state: string, containerId: string | null = 'container1') => ({
    _id: BUILD_ID,
    logs: '',
    deployInfo: { state, containerId, status: null, error: null },
    save: jest.fn().mockResolvedValue(undefined),
  });

  beforeEach(async () => {
    jest.resetAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        DeploymentsService,
        { provide: getModelToken(Build.name), useValue: buildModel },
        { provide: DockerService, useValue: dockerService },
        { provide: ConfigService, useValue: { get: () => '0' } },
      ],
    }).compile();
    service = moduleRef.get(DeploymentsService);
  });

  it('stops a running deployment', async () => {
    buildModel.findOne.mockResolvedValue(deployment('running'));
    dockerService.getContainerState.mockResolvedValue({ status: 'running', exitCode: 0 });
    const claimed = deployment('stopping');
    buildModel.findOneAndUpdate.mockResolvedValue(claimed);

    const result = await service.stop(BUILD_ID, OWNER);

    expect(dockerService.stopContainer).toHaveBeenCalledWith('container1');
    expect(result).toMatchObject({ changed: true, state: 'stopped' });
    expect(claimed.save).toHaveBeenCalled();
  });

  it('treats stopping a stopped deployment as a no-op (idempotent)', async () => {
    buildModel.findOne.mockResolvedValue(deployment('stopped'));
    dockerService.getContainerState.mockResolvedValue({ status: 'exited', exitCode: 0 });

    const result = await service.stop(BUILD_ID, OWNER);

    expect(result).toMatchObject({ changed: false, state: 'stopped' });
    expect(buildModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(dockerService.stopContainer).not.toHaveBeenCalled();
  });

  it('refuses an action while another one is in flight (409)', async () => {
    buildModel.findOne
      .mockResolvedValueOnce(deployment('stopping'))
      .mockReturnValueOnce({ select: jest.fn().mockResolvedValue(deployment('stopping')) });
    buildModel.findOneAndUpdate.mockResolvedValue(null);

    await expect(service.start(BUILD_ID, OWNER)).rejects.toThrow(/stopping; try again/);
    expect(dockerService.startContainer).not.toHaveBeenCalled();
  });

  it('detects a crashed container (drift) before acting', async () => {
    const current = deployment('running');
    buildModel.findOne.mockResolvedValue(current);
    dockerService.getContainerState.mockResolvedValue({ status: 'exited', exitCode: 137 });
    buildModel.findOneAndUpdate.mockResolvedValue(null);
    buildModel.findOne.mockReturnValueOnce(current).mockReturnValueOnce({
      select: jest.fn().mockResolvedValue({ deployInfo: { state: 'failed' } }),
    });

    await expect(service.stop(BUILD_ID, OWNER)).rejects.toThrow(
      /Cannot stop a deployment that is failed/,
    );
    expect(current.deployInfo).toMatchObject({ state: 'failed', status: 'exited' });
    expect(current.deployInfo.error).toMatch(/exit code 137/);
  });

  it('treats deleting a deleted deployment as a no-op (idempotent)', async () => {
    buildModel.findOne.mockResolvedValue(deployment('deleted', null));

    const result = await service.remove(BUILD_ID, OWNER);

    expect(result).toMatchObject({ changed: false, state: 'deleted' });
    expect(dockerService.removeContainerIfExists).not.toHaveBeenCalled();
  });

  it('keeps the artifact on delete and clears the container fields', async () => {
    buildModel.findOne.mockResolvedValue(deployment('stopped'));
    dockerService.getContainerState.mockResolvedValue({ status: 'exited', exitCode: 0 });
    const claimed = deployment('stopping');
    buildModel.findOneAndUpdate.mockResolvedValue(claimed);

    const result = await service.remove(BUILD_ID, OWNER);

    expect(dockerService.removeContainerIfExists).toHaveBeenCalledWith('container1');
    expect(result.state).toBe('deleted');
    expect(claimed.deployInfo).toMatchObject({ containerId: null, url: null });
  });
});
