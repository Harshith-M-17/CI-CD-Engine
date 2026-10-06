import { ConflictException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { DeploymentsService } from './deployments.service';
import { Build } from '../builds/schemas/build.schema';
import { DockerService } from '../common/services/docker.service';

const BUILD_ID = '6ac48e22dda317540b5ba49e';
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
  const buildModel = { findOneAndUpdate: jest.fn(), findById: jest.fn(), updateMany: jest.fn() };
  const dockerService = {
    isDockerAvailable: jest.fn(),
    inspectImage: jest.fn(),
    runContainer: jest.fn(),
    getContainerState: jest.fn(),
    getContainerLogs: jest.fn(),
    buildImage: jest.fn(),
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

    const result = await service.create({ buildId: BUILD_ID });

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

    const error = await service.create({ buildId: BUILD_ID }).catch((e) => e);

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

    await expect(service.create({ buildId: BUILD_ID })).rejects.toThrow(ConflictException);

    expect(dockerService.runContainer).not.toHaveBeenCalled();
    expect(dockerService.buildImage).not.toHaveBeenCalled();
    expect(build.artifact.status).toBe('deleted');
    expect(build.steps.deploy.status).toBe('failure');
  });

  it('explains when a successful build has no deployable artifact', async () => {
    buildModel.findOneAndUpdate.mockResolvedValue(null);
    buildModel.findById.mockReturnValue({
      select: jest.fn().mockResolvedValue({
        status: 'success',
        artifact: { status: 'pending' },
        steps: { deploy: { status: 'pending' } },
      }),
    });

    await expect(service.create({ buildId: BUILD_ID })).rejects.toThrow(
      /no deployable artifact \(artifact status: pending\)/,
    );
  });
});
