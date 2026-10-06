import { Test, TestingModule } from '@nestjs/testing';
import { BuildsController } from './builds.controller';
import { BuildsService } from './builds.service';

const user = { id: 'user1', email: 'u@example.com' };

describe('BuildsController', () => {
  let controller: BuildsController;
  let service: BuildsService;

  const mockBuildsService = {
    startBuild: jest.fn(),
    findAll: jest.fn(),
    findOne: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [BuildsController],
      providers: [
        {
          provide: BuildsService,
          useValue: mockBuildsService,
        },
      ],
    }).compile();

    controller = module.get<BuildsController>(BuildsController);
    service = module.get<BuildsService>(BuildsService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('create', () => {
    it('should start a new build', async () => {
      const startBuildDto = { repoUrl: 'https://github.com/user/repo' };
      const expectedResult = {
        message: 'Build started',
        buildId: '123',
        status: 'in-progress',
      };

      mockBuildsService.startBuild.mockResolvedValue(expectedResult);

      const result = await controller.create(startBuildDto, user);
      expect(result).toEqual(expectedResult);
      expect(service.startBuild).toHaveBeenCalledWith(startBuildDto, 'user1');
    });
  });

  describe('findAll', () => {
    it('should return all builds', async () => {
      const expectedResult = {
        success: true,
        count: 2,
        builds: [],
      };

      mockBuildsService.findAll.mockResolvedValue(expectedResult);

      const result = await controller.findAll(user);
      expect(result).toEqual(expectedResult);
      expect(service.findAll).toHaveBeenCalled();
    });
  });

  describe('findOne', () => {
    it('should return a build by id', async () => {
      const buildId = '123';
      const expectedResult = {
        success: true,
        build: { _id: buildId, repoUrl: 'https://github.com/user/repo' },
      };

      mockBuildsService.findOne.mockResolvedValue(expectedResult);

      const result = await controller.findOne(buildId, user);
      expect(result).toEqual(expectedResult);
      expect(service.findOne).toHaveBeenCalledWith(buildId, 'user1');
    });
  });
});
