import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Build } from '../builds/schemas/build.schema';
import { BuildStatus } from '../common/enums/build-status.enum';
import { BuildStepStatus } from '../common/enums/build-step-status.enum';
import { ArtifactStatus } from '../common/enums/artifact-status.enum';
import { CreateDeploymentDto } from './dto/create-deployment.dto';
import { RefreshDeploymentDto } from './dto/refresh-deployment.dto';
import { DockerService } from '../common/services/docker.service';
import { DEFAULT_CONTAINER_PORT } from '../builds/build-config';

const INTERRUPTED_MESSAGE = 'Interrupted: the server restarted while this deployment was running';

@Injectable()
export class DeploymentsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(DeploymentsService.name);
  /** How long a new container must stay up before the deploy counts as started */
  private readonly startupGraceMs: number;

  constructor(
    @InjectModel(Build.name) private readonly buildModel: Model<Build>,
    private readonly dockerService: DockerService,
    config: ConfigService,
  ) {
    const configured = Number(config.get('DEPLOY_STARTUP_GRACE_MS'));
    this.startupGraceMs = Number.isNaN(configured) || configured < 0 ? 3000 : configured;
  }

  /**
   * A deploy still `running` at startup was killed by a restart; mark it failed
   * so it does not block new deploys of that build forever.
   */
  async onApplicationBootstrap() {
    const result = await this.buildModel.updateMany(
      { 'steps.deploy.status': BuildStepStatus.RUNNING },
      {
        $set: {
          'steps.deploy.status': BuildStepStatus.FAILURE,
          'steps.deploy.logs': INTERRUPTED_MESSAGE,
        },
      },
    );
    if (result.modifiedCount > 0) {
      this.logger.warn(`Marked ${result.modifiedCount} interrupted deployment(s) as failed`);
    }
  }

  /**
   * Deploy a build's tested artifact. There is no clone and no docker build here:
   * the container runs from the exact image ID the tests ran against. If that
   * image is gone, the deploy fails rather than silently rebuilding.
   */
  async create(createDeploymentDto: CreateDeploymentDto) {
    const { buildId } = createDeploymentDto;

    // Atomically claim the build: only a successful build with an available
    // artifact and no deploy already running matches, so two concurrent
    // requests cannot both deploy it.
    const build = await this.buildModel.findOneAndUpdate(
      {
        _id: buildId,
        status: BuildStatus.SUCCESS,
        'artifact.status': ArtifactStatus.AVAILABLE,
        'steps.deploy.status': { $ne: BuildStepStatus.RUNNING },
      },
      {
        $set: {
          'steps.deploy.status': BuildStepStatus.RUNNING,
          'steps.deploy.logs': 'Preparing deployment...',
        },
      },
      { new: true },
    );

    if (!build) {
      throw await this.explainUnclaimableBuild(buildId);
    }

    const { imageRef, imageId } = build.artifact;

    try {
      if (!(await this.dockerService.isDockerAvailable())) {
        throw new Error('Docker is not available. Cannot deploy to platform.');
      }

      // The artifact must still exist with the same content-addressed ID
      const image = await this.dockerService.inspectImage(imageId);
      if (!image) {
        build.artifact.status = ArtifactStatus.DELETED;
        throw new ConflictException(
          `Artifact ${imageRef} no longer exists on this host. Start a new build to deploy this code.`,
        );
      }

      // Run container (replaces any container left by a previous deploy)
      build.steps.deploy.logs = `Starting container from ${imageRef}...`;
      await build.save();

      const containerName = `platform-${buildId}`;
      // Builds from before Phase 3 have no stored config; they were built for port 3000
      const containerPort = build.config?.containerPort ?? DEFAULT_CONTAINER_PORT;
      const runResult = await this.dockerService.runContainer({
        image: imageId,
        containerName,
        containerPort,
        buildId,
      });

      // Liveness check: an app that crashes on startup is a failed deploy, not a
      // success. ("Running" is not "ready": HTTP health checks come in Phase 12.)
      await new Promise((resolve) => setTimeout(resolve, this.startupGraceMs));
      const state = await this.dockerService.getContainerState(runResult.containerId);

      // Persist deployment info, including exactly which artifact is running
      build.deployInfo = {
        url: runResult.url,
        containerId: runResult.containerId,
        containerName,
        status: state?.status ?? 'missing',
        containerPort,
        hostPort: runResult.hostPort || null,
        portMappings: runResult.portMappings || null,
        deployedAt: new Date(),
        imageRef,
        imageId,
        commitSha: build.commitSha,
      };

      if (state?.status !== 'running') {
        const containerLogs = await this.dockerService.getContainerLogs(runResult.containerId);
        throw new UnprocessableEntityException(
          `The app stopped right after starting (container ${state?.status ?? 'missing'}, ` +
            `exit code ${state?.exitCode ?? 'unknown'}). Last log lines:\n${containerLogs.trim()}`,
        );
      }

      build.steps.deploy.status = BuildStepStatus.SUCCESS;
      build.steps.deploy.logs = `Deployed ${imageRef} at ${runResult.url} (container: ${runResult.containerId})`;
      build.logs +=
        `\n\n=== DEPLOY ===\nArtifact: ${imageRef} (${imageId})\n` +
        `Deployed at: ${runResult.url}\nContainer: ${runResult.containerId}\n`;
      await build.save();

      return {
        success: true,
        message: 'Deployed to platform successfully',
        url: runResult.url,
        containerId: runResult.containerId,
        portMappings: runResult.portMappings,
        imageRef,
        imageId,
        commitSha: build.commitSha,
      };
    } catch (error) {
      this.logger.error('Deployment failed:', error.message);

      try {
        build.steps.deploy.status = BuildStepStatus.FAILURE;
        build.steps.deploy.logs = error.message;
        build.logs += `\n\nDEPLOY ERROR: ${error.message}`;
        await build.save();
      } catch (updateError) {
        this.logger.error('Failed to update deploy step after error:', updateError.message);
      }

      if (error instanceof HttpException) {
        throw error;
      }
      throw new InternalServerErrorException(`Failed to deploy to platform: ${error.message}`);
    }
  }

  /**
   * Work out why the atomic claim in create() matched nothing
   */
  private async explainUnclaimableBuild(buildId: string) {
    const build = await this.buildModel
      .findById(buildId)
      .select('status artifact.status steps.deploy.status');
    if (!build) {
      return new NotFoundException(`Build with ID "${buildId}" not found`);
    }
    if (build.status !== BuildStatus.SUCCESS) {
      return new BadRequestException('Cannot deploy a build that has not succeeded');
    }
    if (build.artifact?.status !== ArtifactStatus.AVAILABLE) {
      return new ConflictException(
        `This build has no deployable artifact (artifact status: ${build.artifact?.status ?? 'none'}). ` +
          'Start a new build to deploy this code.',
      );
    }
    return new ConflictException('A deployment for this build is already running');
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
      const state = await this.dockerService.getContainerState(containerId);

      build.deployInfo.status = state?.status ?? 'missing';
      build.deployInfo.hostPort = info.hostPort;
      build.deployInfo.url = info.url;
      build.deployInfo.portMappings = info.portMappings;
      await build.save();

      return { success: true, deployInfo: build.deployInfo };
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof BadRequestException) {
        throw error;
      }
      this.logger.error('Error refreshing deploy info:', error.message);
      throw new Error(`Failed to refresh deploy info: ${error.message}`);
    }
  }
}
