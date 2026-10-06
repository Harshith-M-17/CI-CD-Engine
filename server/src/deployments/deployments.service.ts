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
import { DeploymentState, TRANSITIONAL_STATES } from '../common/enums/deployment-state.enum';
import { CreateDeploymentDto } from './dto/create-deployment.dto';
import { RefreshDeploymentDto } from './dto/refresh-deployment.dto';
import { DockerService } from '../common/services/docker.service';
import { DEFAULT_CONTAINER_PORT } from '../builds/build-config';

const INTERRUPTED_MESSAGE = 'Interrupted: the server restarted while this deployment was running';

export type LifecycleAction = 'stop' | 'start' | 'restart' | 'delete';

/**
 * The deployment state machine. For each action: the states it may start from,
 * the transitional state held while it runs, and the states in which it is a
 * no-op (so repeating a request is safe: idempotency).
 */
export const LIFECYCLE: Record<
  LifecycleAction,
  { from: DeploymentState[]; via: DeploymentState; noopIn: DeploymentState[] }
> = {
  stop: {
    from: [DeploymentState.RUNNING],
    via: DeploymentState.STOPPING,
    noopIn: [DeploymentState.STOPPED],
  },
  start: {
    from: [DeploymentState.STOPPED, DeploymentState.FAILED],
    via: DeploymentState.STARTING,
    noopIn: [DeploymentState.RUNNING],
  },
  restart: {
    from: [DeploymentState.RUNNING, DeploymentState.STOPPED, DeploymentState.FAILED],
    via: DeploymentState.STARTING,
    noopIn: [],
  },
  delete: {
    from: [DeploymentState.RUNNING, DeploymentState.STOPPED, DeploymentState.FAILED],
    via: DeploymentState.STOPPING,
    noopIn: [DeploymentState.DELETED],
  },
};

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
   * After a restart: a deploy step still `running` was killed mid-way, and any
   * deployment stuck in a transitional state gets its real state from Docker.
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

    const stuck = await this.buildModel.find({
      'deployInfo.state': { $in: TRANSITIONAL_STATES },
    });
    for (const build of stuck) {
      await this.syncState(build, true).catch((error) =>
        this.logger.warn(`Could not reconcile deployment ${build._id}: ${error.message}`),
      );
    }
  }

  /**
   * Deploy (or redeploy) a build's tested artifact. There is no clone and no
   * docker build here: the container runs from the exact image ID the tests ran
   * against. If that image is gone, the deploy fails rather than silently rebuilding.
   */
  async create(createDeploymentDto: CreateDeploymentDto, ownerId: string) {
    const { buildId } = createDeploymentDto;

    // Atomically claim the build: only a successful build with an available
    // artifact and no lifecycle action in flight matches, so concurrent requests
    // cannot both deploy it.
    const build = await this.buildModel.findOneAndUpdate(
      {
        _id: buildId,
        owner: ownerId,
        status: BuildStatus.SUCCESS,
        'artifact.status': ArtifactStatus.AVAILABLE,
        'steps.deploy.status': { $ne: BuildStepStatus.RUNNING },
        'deployInfo.state': { $nin: TRANSITIONAL_STATES },
      },
      {
        $set: {
          'steps.deploy.status': BuildStepStatus.RUNNING,
          'steps.deploy.logs': 'Preparing deployment...',
          'deployInfo.state': DeploymentState.CREATED,
          'deployInfo.stateChangedAt': new Date(),
        },
      },
      { new: true },
    );

    if (!build) {
      throw await this.explainUnclaimableBuild(buildId, ownerId);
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

      build.steps.deploy.logs = `Starting container from ${imageRef}...`;
      build.deployInfo.state = DeploymentState.STARTING;
      await build.save();

      // Replaces any container left by a previous deploy of this build
      const containerName = `platform-${buildId}`;
      // Builds from before Phase 3 have no stored config; they were built for port 3000
      const containerPort = build.config?.containerPort ?? DEFAULT_CONTAINER_PORT;
      const runResult = await this.dockerService.runContainer({
        image: imageId,
        containerName,
        containerPort,
        buildId,
      });
      const outcome = await this.checkStillRunning(runResult.containerId);

      // Persist deployment info, including exactly which artifact is running
      build.deployInfo = {
        url: runResult.url,
        containerId: runResult.containerId,
        containerName,
        status: outcome.status,
        state: outcome.state,
        error: outcome.error,
        stateChangedAt: new Date(),
        containerPort,
        hostPort: runResult.hostPort || null,
        portMappings: runResult.portMappings || null,
        deployedAt: new Date(),
        imageRef,
        imageId,
        commitSha: build.commitSha,
      };

      if (outcome.state === DeploymentState.FAILED) {
        throw new UnprocessableEntityException(outcome.error);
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
        state: DeploymentState.RUNNING,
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
        build.deployInfo.error = error.message;
        // A failure before the new container started leaves the previous one as it was
        await this.syncState(build, true);
        if (TRANSITIONAL_STATES.includes(build.deployInfo.state)) {
          build.deployInfo.state = DeploymentState.FAILED;
        }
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

  stop(buildId: string, ownerId: string) {
    return this.runAction(buildId, ownerId, 'stop', async (containerId) => {
      await this.dockerService.stopContainer(containerId);
      return { state: DeploymentState.STOPPED, status: 'exited', error: null };
    });
  }

  start(buildId: string, ownerId: string) {
    return this.runAction(buildId, ownerId, 'start', async (containerId) => {
      await this.dockerService.startContainer(containerId);
      return this.checkStillRunning(containerId);
    });
  }

  restart(buildId: string, ownerId: string) {
    return this.runAction(buildId, ownerId, 'restart', async (containerId) => {
      await this.dockerService.restartContainer(containerId);
      return this.checkStillRunning(containerId);
    });
  }

  /**
   * Remove the container. The artifact image is kept, so the build can be redeployed.
   */
  remove(buildId: string, ownerId: string) {
    return this.runAction(buildId, ownerId, 'delete', async (containerId) => {
      await this.dockerService.removeContainerIfExists(containerId);
      return { state: DeploymentState.DELETED, status: 'removed', error: null };
    });
  }

  /**
   * Shared flow for lifecycle actions:
   * 1. reconcile with Docker, 2. no-op if already in the target state (idempotent),
   * 3. atomically claim a transitional state, 4. call Docker, 5. record the outcome.
   */
  private async runAction(
    buildId: string,
    ownerId: string,
    action: LifecycleAction,
    perform: (
      containerId: string,
    ) => Promise<{ state: DeploymentState; status: string; error: string | null }>,
  ) {
    const rule = LIFECYCLE[action];

    const current = await this.buildModel.findOne({ _id: buildId, owner: ownerId });
    if (!current) {
      throw new NotFoundException(`Build with ID "${buildId}" not found`);
    }
    if (!current.deployInfo?.containerId && current.deployInfo?.state !== DeploymentState.DELETED) {
      throw new BadRequestException('This build has not been deployed');
    }
    await this.syncState(current);
    if (rule.noopIn.includes(current.deployInfo.state)) {
      return this.result(current, `Deployment is already ${current.deployInfo.state}`, false);
    }

    const build = await this.buildModel.findOneAndUpdate(
      { _id: buildId, owner: ownerId, 'deployInfo.state': { $in: rule.from } },
      {
        $set: { 'deployInfo.state': rule.via, 'deployInfo.stateChangedAt': new Date() },
      },
      { new: true },
    );
    if (!build) {
      const state = (
        await this.buildModel.findOne({ _id: buildId, owner: ownerId }).select('deployInfo.state')
      )?.deployInfo?.state;
      throw new ConflictException(
        TRANSITIONAL_STATES.includes(state)
          ? `The deployment is ${state}; try again in a moment`
          : `Cannot ${action} a deployment that is ${state}`,
      );
    }

    const containerId = build.deployInfo.containerId;
    try {
      const outcome = await perform(containerId);
      Object.assign(build.deployInfo, { ...outcome, stateChangedAt: new Date() });
      if (outcome.state === DeploymentState.DELETED) {
        Object.assign(build.deployInfo, { containerId: null, url: null, portMappings: null });
      }
      build.logs += `\n🔁 ${action} → ${outcome.state}\n`;
      await build.save();
      this.logger.log(`Deployment ${buildId}: ${action} → ${outcome.state}`);

      if (outcome.state === DeploymentState.FAILED) {
        throw new UnprocessableEntityException(outcome.error);
      }
      return this.result(build, `Deployment ${outcome.state}`, true);
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      // Whatever went wrong, record what Docker now reports instead of guessing
      build.deployInfo.error = error.message;
      await this.syncState(build, true);
      throw new InternalServerErrorException(`Failed to ${action} deployment: ${error.message}`);
    }
  }

  private result(build: Build, message: string, changed: boolean) {
    return {
      success: true,
      changed,
      message,
      state: build.deployInfo.state,
      deployInfo: build.deployInfo,
    };
  }

  /**
   * Liveness check: an app that exits right after starting is a failure, not a
   * success. ("Running" is not "ready": HTTP health checks come in Phase 12.)
   */
  private async checkStillRunning(containerId: string) {
    await new Promise((resolve) => setTimeout(resolve, this.startupGraceMs));
    const state = await this.dockerService.getContainerState(containerId);
    if (state?.status === 'running') {
      return { state: DeploymentState.RUNNING, status: 'running', error: null };
    }
    const logs = await this.dockerService.getContainerLogs(containerId);
    return {
      state: DeploymentState.FAILED,
      status: state?.status ?? 'missing',
      error:
        `The app stopped right after starting (container ${state?.status ?? 'missing'}, ` +
        `exit code ${state?.exitCode ?? 'unknown'}). Last log lines:\n${logs.trim()}`,
    };
  }

  /**
   * Drift detection: make the stored state match what Docker reports, e.g. a
   * container that crashed or was removed outside DeployForge. Transitional
   * states are left alone (an action is in flight) unless `force` is set.
   */
  private async syncState(build: Build, force = false): Promise<void> {
    const info = build.deployInfo;
    if (!info?.containerId || info.state === DeploymentState.DELETED) {
      return;
    }
    if (!force && TRANSITIONAL_STATES.includes(info.state)) {
      return;
    }

    const actual = await this.dockerService.getContainerState(info.containerId);
    let state: DeploymentState;
    let error = info.error ?? null;

    if (!actual) {
      state = DeploymentState.FAILED;
      error = 'The container no longer exists (it was removed outside DeployForge)';
    } else if (actual.status === 'running') {
      state = DeploymentState.RUNNING;
    } else if (actual.status === 'restarting') {
      state = DeploymentState.STARTING;
    } else if (
      info.state === DeploymentState.STOPPED ||
      info.state === DeploymentState.STOPPING ||
      (info.state === null && actual.exitCode === 0)
    ) {
      state = DeploymentState.STOPPED; // stopped on purpose
    } else {
      state = DeploymentState.FAILED;
      if (info.state !== DeploymentState.FAILED) {
        error = `The container ${actual.status} unexpectedly (exit code ${actual.exitCode})`;
      }
    }

    const status = actual?.status ?? 'missing';
    if (state !== info.state || status !== info.status || error !== info.error) {
      if (state !== info.state) {
        info.stateChangedAt = new Date();
      }
      Object.assign(info, { state, status, error });
      if (!actual) {
        info.url = null;
      }
      await build.save();
    }
  }

  /**
   * Work out why the atomic claim in create() matched nothing
   */
  private async explainUnclaimableBuild(buildId: string, ownerId: string) {
    const build = await this.buildModel
      .findOne({ _id: buildId, owner: ownerId })
      .select('status artifact.status steps.deploy.status deployInfo.state');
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
    return new ConflictException('A deployment action for this build is already in progress');
  }

  /**
   * Deployments that exist (not deleted), with state reconciled against Docker
   */
  async findAll(ownerId: string) {
    try {
      const deployments = await this.buildModel
        .find({
          owner: ownerId,
          'deployInfo.containerId': { $ne: null },
          'deployInfo.state': { $ne: DeploymentState.DELETED },
        })
        .sort({ 'deployInfo.deployedAt': -1 })
        .exec();

      await Promise.all(
        deployments.map((build) =>
          this.syncState(build).catch((error) =>
            this.logger.warn(`Could not reconcile ${build._id}: ${error.message}`),
          ),
        ),
      );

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
   * Refresh deployment info (state, port mappings, URL) for a build
   */
  async refresh(refreshDeploymentDto: RefreshDeploymentDto, ownerId: string) {
    const { buildId } = refreshDeploymentDto;

    try {
      const build = await this.buildModel.findOne({ _id: buildId, owner: ownerId });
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
      build.deployInfo.hostPort = info.hostPort;
      build.deployInfo.url = info.url;
      build.deployInfo.portMappings = info.portMappings;
      await this.syncState(build);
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
