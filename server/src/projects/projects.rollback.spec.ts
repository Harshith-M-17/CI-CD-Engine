import { BadRequestException, ConflictException } from '@nestjs/common';
import { ProjectsService } from './projects.service';

describe('ProjectsService.rollback', () => {
  const projectModel = { findOne: jest.fn() };
  const buildModel = { findOne: jest.fn() };
  const history = { findForProject: jest.fn() };
  const deployments = { create: jest.fn() };
  const service = new ProjectsService(
    projectModel as never,
    buildModel as never,
    {} as never,
    {} as never,
    {} as never,
    deployments as never,
    history as never,
  );

  const target = (overrides = {}) => ({
    _id: 'd3',
    version: 3,
    build: 'b1',
    imageId: 'sha256:aaa',
    status: 'superseded',
    health: { status: 'healthy' },
    ...overrides,
  });

  beforeEach(() => {
    jest.resetAllMocks();
    projectModel.findOne.mockResolvedValue({ id: 'p1' });
  });

  it('redeploys the same build (existing image), recorded as a rollback of v3', async () => {
    history.findForProject.mockResolvedValue(target());
    buildModel.findOne.mockResolvedValue({
      id: 'b1',
      artifact: { status: 'available', imageId: 'sha256:aaa' },
    });
    deployments.create.mockResolvedValue({ version: 6 });

    await service.rollback('p1', 'u1', 'd3');

    expect(deployments.create).toHaveBeenCalledWith({ buildId: 'b1' }, 'u1', {
      kind: 'rollback',
      trigger: 'rollback',
      rollbackOf: expect.objectContaining({ version: 3 }),
    });
  });

  it('refuses the version that is already live', async () => {
    history.findForProject.mockResolvedValue(target({ status: 'running' }));
    await expect(service.rollback('p1', 'u1', 'd3')).rejects.toThrow(ConflictException);
  });

  it('refuses a version that never passed its health check', async () => {
    history.findForProject.mockResolvedValue(
      target({ status: 'failed', health: { status: 'unhealthy' } }),
    );
    await expect(service.rollback('p1', 'u1', 'd3')).rejects.toThrow(BadRequestException);
  });

  it('refuses (instead of rebuilding) when the image was pruned', async () => {
    history.findForProject.mockResolvedValue(target());
    buildModel.findOne.mockResolvedValue({
      id: 'b1',
      artifact: { status: 'deleted', imageId: 'sha256:aaa' },
    });
    await expect(service.rollback('p1', 'u1', 'd3')).rejects.toThrow(/never rebuilds/);
    expect(deployments.create).not.toHaveBeenCalled();
  });
});
