import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Build } from '../builds/schemas/build.schema';
import { BuildStatus } from '../common/enums/build-status.enum';
import { BuildStepStatus } from '../common/enums/build-step-status.enum';
import { CreateDeploymentDto } from './dto/create-deployment.dto';
import { RefreshDeploymentDto } from './dto/refresh-deployment.dto';
import { GitService } from '../common/services/git.service';
import { DockerService } from '../common/services/docker.service';

@Injectable()
export class DeploymentsService {
  private readonly logger = new Logger(DeploymentsService.name);

  constructor(
    @InjectModel(Build.name) private readonly buildModel: Model<Build>,
    private readonly gitService: GitService,
    private readonly dockerService: DockerService,
  ) {}

  /**
   * Deploy a successful build to the platform
   */
  async create(createDeploymentDto: CreateDeploymentDto) {
    const { buildId } = createDeploymentDto;
    let tempDir: string;

    try {
      const build = await this.buildModel.findById(buildId);

      if (!build) {
        throw new NotFoundException(`Build with ID "${buildId}" not found`);
      }

      if (build.status !== BuildStatus.SUCCESS) {
        throw new BadRequestException(
          'Cannot deploy a build that has not succeeded',
        );
      }

      // Update deploy step to pending
      build.steps.deploy.status = BuildStepStatus.PENDING;
      build.steps.deploy.logs = 'Preparing platform deployment...';
      await build.save();

      // Clone repository for deployment
      this.logger.log(`Cloning repository for deployment: ${build.repoUrl}`);
      tempDir = await this.gitService.cloneRepository(
        build.repoUrl,
        `deploy-${buildId}`,
      );

      // Verify Docker availability
      if (!(await this.dockerService.isDockerAvailable())) {
        throw new Error(
          'Docker is not available. Cannot deploy to platform.',
        );
      }

      const imageName = `platform-deploy-${buildId}`;
      const containerName = `platform-${buildId}`;

      // Build image for deployment
      build.steps.deploy.logs = 'Building Docker image for deployment...';
      await build.save();

      await this.dockerService.buildDockerImage(tempDir, imageName);

      // Run container
      build.steps.deploy.logs = 'Starting container on platform...';
      await build.save();

      const containerPort = 3000;
      const runResult = await this.dockerService.runDockerContainer(
        imageName,
        containerName,
        containerPort,
      );

      // Persist deployment info
      build.steps.deploy.status = BuildStepStatus.SUCCESS;
      build.steps.deploy.logs = `Deployed at ${runResult.url} (container: ${runResult.containerId})`;
      build.deployInfo = {
        url: runResult.url,
        containerId: runResult.containerId,
        hostPort: runResult.hostPort || null,
        portMappings: runResult.portMappings || null,
        deployedAt: new Date(),
      };
      build.logs += `\n\n=== DEPLOY ===\nDeployed at: ${runResult.url}\nContainer: ${runResult.containerId}\n`;
      await build.save();

      return {
        success: true,
        message: 'Deployed to platform successfully',
        url: runResult.url,
        containerId: runResult.containerId,
        portMappings: runResult.portMappings,
      };
    } catch (error) {
      this.logger.error('Deployment failed:', error.message);

      try {
        const build = await this.buildModel.findById(buildId);
        if (build) {
          build.steps.deploy.status = BuildStepStatus.FAILURE;
          build.steps.deploy.logs = error.message;
          build.status =
            build.status === BuildStatus.SUCCESS
              ? BuildStatus.SUCCESS
              : BuildStatus.FAILED;
          build.logs += `\n\nDEPLOY ERROR: ${error.message}`;
          await build.save();
        }
      } catch (updateError) {
        this.logger.error(
          'Failed to update deploy step after error:',
          updateError.message,
        );
      }

      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      throw new Error(`Failed to deploy to platform: ${error.message}`);
    } finally {
      if (tempDir) {
        this.gitService.cleanupTempDir(tempDir);
      }
    }
  }

  /**
   * List all active deployments
   */
  async findAll() {
    try {
      const deployments = await this.buildModel
        .find({ 'deployInfo.url': { $exists: true, $ne: null } })
        .sort({ 'deployInfo.deployedAt': -1 })
        .exec();

      return {
        success: true,
        count: deployments.length,
        deployments,
      };
    } catch (error) {
      this.logger.error('Error fetching deployments:', error.message);
      throw new Error(`Failed to fetch deployments: ${error.message}`);
    }
  }

  /**
   * Refresh deployment info (port mappings, URL) for a build
   */
  async refresh(refreshDeploymentDto: RefreshDeploymentDto) {
    const { buildId } = refreshDeploymentDto;

    try {
      const build = await this.buildModel.findById(buildId);
      if (!build) {
        throw new NotFoundException(`Build with ID "${buildId}" not found`);
      }

      const containerId = build.deployInfo?.containerId;
      if (!containerId) {
        throw new BadRequestException(
          'No container ID stored for this build — it has not been deployed',
        );
      }

      const info = await this.dockerService.inspectContainerPorts(containerId);

      build.deployInfo = build.deployInfo || {
        url: null,
        containerId: null,
        hostPort: null,
        portMappings: null,
        deployedAt: null,
      };
      build.deployInfo.hostPort = info.hostPort;
      build.deployInfo.url = info.url;
      build.deployInfo.portMappings = info.portMappings;
      await build.save();

      return { success: true, deployInfo: build.deployInfo };
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      this.logger.error('Error refreshing deploy info:', error.message);
      throw new Error(`Failed to refresh deploy info: ${error.message}`);
    }
  }
}
