import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Model, Types } from 'mongoose';
import { Build } from '../builds/schemas/build.schema';
import { BuildStatus } from '../common/enums/build-status.enum';
import { BuildStepStatus } from '../common/enums/build-step-status.enum';
import { ArtifactStatus } from '../common/enums/artifact-status.enum';
import { DeploymentState, TRANSITIONAL_STATES } from '../common/enums/deployment-state.enum';
import { CreateDeploymentDto } from './dto/create-deployment.dto';
import { RefreshDeploymentDto } from './dto/refresh-deployment.dto';
import { DockerService } from '../common/services/docker.service';
import { DeploymentSyncService } from './deployment-sync.service';
import { EventsPublisher } from '../events/events.publisher';
import { DeploymentHistoryService } from './deployment-history.service';
import { Deployment } from './schemas/deployment.schema';

export interface DeployOptions {
  kind?: 'deploy' | 'rollback';
  trigger?: 'manual' | 'auto' | 'rollback';
  /** For a rollback: the earlier version being restored */
  rollbackOf?: Deployment | null;
}
import {
  addJob,
  DEPLOYMENT_JOB_OPTIONS,
  DEPLOYMENT_QUEUE,
  DeploymentAction,
  DeploymentJobData,
} from '../queue/queue.constants';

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

/**
 * API side of deployments: validates the request, atomically claims a
 * transitional state (so only one action per deployment is ever in flight), and
 * queues the Docker work for the worker (worker/deployment.processor.ts).
 * Responses are 202 Accepted; clients follow progress through the build's state.
 */
@Injectable()
export class DeploymentsService {
  private readonly logger = new Logger(DeploymentsService.name);

  constructor(
    @InjectModel(Build.name) private readonly buildModel: Model<Build>,
    @InjectQueue(DEPLOYMENT_QUEUE) private readonly queue: Queue<DeploymentJobData>,
    private readonly dockerService: DockerService,
    private readonly sync: DeploymentSyncService,
    private readonly events: EventsPublisher,
    private readonly history: DeploymentHistoryService,
  ) {}

  /**
   * Deploy (or redeploy) a build's tested artifact. The worker runs the exact
   * image ID the tests ran against; nothing is rebuilt.
   */
  async create(
    createDeploymentDto: CreateDeploymentDto,
    ownerId: string,
    options: DeployOptions = {},
  ) {
    const { buildId } = createDeploymentDto;
    const jobId = this.newJobId(buildId, 'deploy');
    // The version record's ID is set inside the claim, so the build always points at it
    const deploymentId = new Types.ObjectId();

    // Atomic claim: only a successful build with an available artifact and no
    // action in flight matches, so concurrent requests cannot both deploy it.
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
          'steps.deploy.logs': 'Deployment queued...',
          'deployInfo.state': DeploymentState.CREATED,
          'deployInfo.stateChangedAt': new Date(),
          'deployInfo.jobId': jobId,
          'deployInfo.requestedAt': new Date(),
          'deployInfo.deploymentId': deploymentId,
        },
      },
      { new: true },
    );
    if (!build) {
      throw await this.explainUnclaimableBuild(buildId, ownerId);
    }

    const record = await this.history.create({
      id: deploymentId,
      build,
      kind: options.kind ?? 'deploy',
      trigger: options.trigger ?? 'manual',
      rollbackOf: options.rollbackOf,
    });
    const result = await this.enqueue(build, 'deploy', jobId, deploymentId);
    return { ...result, deploymentId, version: record.version };
  }

  stop(buildId: string, ownerId: string) {
    return this.requestAction(buildId, ownerId, 'stop');
  }

  start(buildId: string, ownerId: string) {
    return this.requestAction(buildId, ownerId, 'start');
  }

  restart(buildId: string, ownerId: string) {
    return this.requestAction(buildId, ownerId, 'restart');
  }

  /** Remove the container; the artifact image is kept so the build can be redeployed */
  remove(buildId: string, ownerId: string) {
    return this.requestAction(buildId, ownerId, 'delete');
  }

  /**
   * 1. reconcile with Docker, 2. no-op if already in the target state (idempotent),
   * 3. atomically claim a transitional state, 4. queue the work for the worker.
   */
  private async requestAction(buildId: string, ownerId: string, action: LifecycleAction) {
    const rule = LIFECYCLE[action];

    const current = await this.buildModel.findOne({ _id: buildId, owner: ownerId });
    if (!current) {
      throw new NotFoundException(`Build with ID "${buildId}" not found`);
    }
    if (!current.deployInfo?.containerId && current.deployInfo?.state !== DeploymentState.DELETED) {
      throw new BadRequestException('This build has not been deployed');
    }
    await this.sync.syncState(current);
    if (rule.noopIn.includes(current.deployInfo.state)) {
      return this.result(current, `Deployment is already ${current.deployInfo.state}`, false);
    }

    const jobId = this.newJobId(buildId, action);
    const build = await this.buildModel.findOneAndUpdate(
      { _id: buildId, owner: ownerId, 'deployInfo.state': { $in: rule.from } },
      {
        $set: {
          'deployInfo.state': rule.via,
          'deployInfo.stateChangedAt': new Date(),
          'deployInfo.jobId': jobId,
        },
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

    return this.enqueue(build, action, jobId);
  }

  /** Unique per request, so a finished job's ID is never reused (BullMQ would ignore it) */
  private newJobId(buildId: string, action: DeploymentAction) {
    return `${buildId}-${action}-${Date.now()}`;
  }

  private async enqueue(
    build: Build,
    action: DeploymentAction,
    jobId: string,
    deploymentId?: Types.ObjectId,
  ) {
    try {
      await addJob(
        this.queue,
        action,
        { buildId: build.id, action },
        { ...DEPLOYMENT_JOB_OPTIONS, jobId },
      );
    } catch (error) {
      // Redis is down: release the claim so the deployment is not stuck mid-transition
      this.logger.error(`Could not queue ${action} for ${build.id}: ${error.message}`);
      build.deployInfo.error = `Could not queue ${action}: ${error.message}`;
      build.deployInfo.jobId = null; // a late-arriving job must not act on this claim
      if (deploymentId) {
        await this.history.markFailed(deploymentId, build.deployInfo.error);
      }
      if (action === 'deploy') {
        build.steps.deploy.status = BuildStepStatus.FAILURE;
        build.steps.deploy.logs = build.deployInfo.error;
      }
      await this.sync.syncState(build, true);
      if (TRANSITIONAL_STATES.includes(build.deployInfo.state)) {
        build.deployInfo.state = DeploymentState.FAILED;
      }
      await build.save();
      await this.events.publishBuild(build);
      throw new ServiceUnavailableException('The job queue is unavailable; try again shortly');
    }
    await this.events.publishBuild(build); // claimed: created / starting / stopping
    return { ...this.result(build, `${action} queued`, true), jobId };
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
        this.sync
          .syncState(build)
          .catch((error) => this.logger.warn(`Could not reconcile ${build._id}: ${error.message}`)),
      ),
    );

    return { success: true, count: deployments.length, deployments };
  }

  /**
   * Refresh deployment info (state, port mappings, URL) for a build
   */
  async refresh(refreshDeploymentDto: RefreshDeploymentDto, ownerId: string) {
    const { buildId } = refreshDeploymentDto;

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
    await this.sync.syncState(build);
    await build.save();

    return { success: true, deployInfo: build.deployInfo };
  }
}
