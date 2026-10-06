import { ConflictException } from '@nestjs/common';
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
    runDockerContainer: jest.fn(),
    buildDockerImage: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    dockerService.isDockerAvailable.mockResolvedValue(true);

    const moduleRef = await Test.createTestingModule({
      providers: [
        DeploymentsService,
        { provide: getModelToken(Build.name), useValue: buildModel },
        { provide: DockerService, useValue: dockerService },
      ],
    }).compile();
    service = moduleRef.get(DeploymentsService);
  });

  it('runs the tested image ID and never builds an image', async () => {
    const build = claimedBuild();
    buildModel.findOneAndUpdate.mockResolvedValue(build);
    dockerService.inspectImage.mockResolvedValue({ id: IMAGE_ID, sizeBytes: 1 });
    dockerService.runDockerContainer.mockResolvedValue({
      containerId: 'container1',
      hostPort: '50000',
      url: 'http://localhost:50000',
      portMappings: '',
    });

    const result = await service.create({ buildId: BUILD_ID });

    expect(dockerService.runDockerContainer).toHaveBeenCalledWith(
      IMAGE_ID,
      `platform-${BUILD_ID}`,
      3000,
    );
    expect(dockerService.buildDockerImage).not.toHaveBeenCalled();
    expect(result).toMatchObject({ imageRef: IMAGE_REF, imageId: IMAGE_ID });
    expect(build.steps.deploy.status).toBe('success');
    expect(build.deployInfo).toMatchObject({ imageId: IMAGE_ID, commitSha: 'abc1234def' });
  });

  it('refuses to deploy (and never rebuilds) when the artifact image is gone', async () => {
    const build = claimedBuild();
    buildModel.findOneAndUpdate.mockResolvedValue(build);
    dockerService.inspectImage.mockResolvedValue(null);

    await expect(service.create({ buildId: BUILD_ID })).rejects.toThrow(ConflictException);

    expect(dockerService.runDockerContainer).not.toHaveBeenCalled();
    expect(dockerService.buildDockerImage).not.toHaveBeenCalled();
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
