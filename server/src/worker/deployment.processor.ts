import { Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job, UnrecoverableError } from 'bullmq';
import { Model } from 'mongoose';
import { Build } from '../builds/schemas/build.schema';
import { DEFAULT_CONTAINER_PORT } from '../builds/build-config';
import { BuildStepStatus } from '../common/enums/build-step-status.enum';
import { ArtifactStatus } from '../common/enums/artifact-status.enum';
import { DeploymentState, TRANSITIONAL_STATES } from '../common/enums/deployment-state.enum';
import { DockerService } from '../common/services/docker.service';
import { ActionOutcome, DeploymentSyncService } from '../deployments/deployment-sync.service';
import { DEPLOYMENT_QUEUE, DeploymentAction, DeploymentJobData } from '../queue/queue.constants';
import { EventsPublisher } from '../events/events.publisher';

/**
 * Runs deployment jobs queued by the API: deploy (run the tested artifact) and
 * the lifecycle actions. The API already validated ownership and claimed a
 * transitional state; this records the outcome Docker actually produced.
 */
@Processor(DEPLOYMENT_QUEUE, { autorun: false }) // started by WorkerBootstrapService after recovery
export class DeploymentProcessor extends WorkerHost {
  private readonly logger = new Logger(DeploymentProcessor.name);

  constructor(
    @InjectModel(Build.name) private readonly buildModel: Model<Build>,
    private readonly dockerService: DockerService,
    private readonly sync: DeploymentSyncService,
    private readonly events: EventsPublisher,
  ) {
    super();
  }

  /** Save + tell the browser */
  private async persist(build: Build) {
    await build.save();
    await this.events.publishBuild(build);
  }

  async process(job: Job<DeploymentJobData>): Promise<ActionOutcome> {
    const { buildId, action } = job.data;
    const build = await this.buildModel.findById(buildId);
    if (!build) {
      throw new UnrecoverableError('Build no longer exists');
    }
    // Only the job recorded by the API's claim may act; anything else is stale
    if (build.deployInfo?.jobId !== job.id) {
      this.logger.warn(`Skipping stale job ${job.id} for ${buildId}`);
      return { state: build.deployInfo?.state, status: build.deployInfo?.status, error: null };
    }

    let outcome: ActionOutcome;
    try {
      outcome =
        action === 'deploy' ? await this.deploy(build) : await this.lifecycle(build, action);
    } catch (error) {
      await this.recordFailure(build, action, error.message);
      throw new UnrecoverableError(error.message); // deploy actions are never retried automatically
    }

    this.logger.log(`Deployment ${buildId}: ${action} → ${outcome.state}`);
    if (outcome.state === DeploymentState.FAILED) {
      throw new UnrecoverableError(outcome.error);
    }
    return outcome;
  }

  /**
   * Run the build's tested artifact: no clone and no docker build. If the image
   * is gone, fail instead of silently rebuilding.
   */
  private async deploy(build: Build): Promise<ActionOutcome> {
    const buildId = build.id;
    const { imageRef, imageId } = build.artifact;
    const requestedAt = build.deployInfo.requestedAt;

    if (!(await this.dockerService.isDockerAvailable())) {
      throw new Error('Docker is not available. Cannot deploy to platform.');
    }
    // The artifact must still exist with the same content-addressed ID
    if (!(await this.dockerService.inspectImage(imageId))) {
      build.artifact.status = ArtifactStatus.DELETED;
      throw new Error(
        `Artifact ${imageRef} no longer exists on this host. Start a new build to deploy this code.`,
      );
    }

    build.steps.deploy.logs = `Starting container from ${imageRef}...`;
    build.deployInfo.state = DeploymentState.STARTING;
    await this.persist(build);

    // Replaces any container left by a previous deploy of this build
    const containerName = `platform-${buildId}`;
    // Builds from before Phase 3 have no stored config; they were built for port 3000
    const containerPort = build.config?.containerPort ?? DEFAULT_CONTAINER_PORT;
    const run = await this.dockerService.runContainer({
      image: imageId,
      containerName,
      containerPort,
      buildId,
    });
    const outcome = await this.sync.checkStillRunning(run.containerId);

    // Record exactly which artifact is running
    build.deployInfo = {
      url: run.url,
      containerId: run.containerId,
      containerName,
      status: outcome.status,
      state: outcome.state,
      error: outcome.error,
      jobId: build.deployInfo.jobId,
      requestedAt,
      stateChangedAt: new Date(),
      containerPort,
      hostPort: run.hostPort || null,
      portMappings: run.portMappings || null,
      deployedAt: new Date(),
      imageRef,
      imageId,
      commitSha: build.commitSha,
    };

    if (outcome.state === DeploymentState.FAILED) {
      build.steps.deploy.status = BuildStepStatus.FAILURE;
      build.steps.deploy.logs = outcome.error;
      build.logs += `\n\nDEPLOY ERROR: ${outcome.error}`;
    } else {
      build.steps.deploy.status = BuildStepStatus.SUCCESS;
      build.steps.deploy.logs = `Deployed ${imageRef} at ${run.url} (container: ${run.containerId})`;
      build.logs +=
        `\n\n=== DEPLOY ===\nArtifact: ${imageRef} (${imageId})\n` +
        `Deployed at: ${run.url}\nContainer: ${run.containerId}\n`;
    }
    await this.persist(build);

    if (outcome.state === DeploymentState.RUNNING && build.project) {
      return this.enforceOneLiveDeployment(build, outcome);
    }
    return outcome;
  }

  /**
   * One live deployment per project. The new container is already running, so
   * old ones are removed only now: a failed deploy never takes the old version
   * down. If two deploys of a project race, the most recent REQUEST wins,
   * whichever finishes first (comparing request times, not completion times).
   */
  private async enforceOneLiveDeployment(build: Build, outcome: ActionOutcome) {
    const mine = build.deployInfo.requestedAt?.getTime() ?? 0;
    const others = await this.buildModel.find({
      project: build.project,
      _id: { $ne: build._id },
      'deployInfo.containerId': { $ne: null },
      'deployInfo.state': { $ne: DeploymentState.DELETED },
    });

    const newer = others.find(
      (other) =>
        (other.deployInfo.requestedAt?.getTime() ?? 0) > mine &&
        [DeploymentState.CREATED, DeploymentState.STARTING, DeploymentState.RUNNING].includes(
          other.deployInfo.state,
        ),
    );
    if (newer) {
      // A later deploy request exists: step aside
      await this.retire(build, `superseded by the newer deploy of build ${newer.id}`);
      return { state: DeploymentState.DELETED, status: 'removed', error: null };
    }

    for (const old of others) {
      // An old deployment with its own action in flight is left for that action to finish
      if (!TRANSITIONAL_STATES.includes(old.deployInfo.state)) {
        await this.retire(old, `replaced by build ${build.id}`);
      }
    }
    return outcome;
  }

  private async retire(build: Build, reason: string) {
    await this.dockerService.removeContainerIfExists(build.deployInfo.containerId);
    Object.assign(build.deployInfo, {
      state: DeploymentState.DELETED,
      status: 'removed',
      containerId: null,
      url: null,
      portMappings: null,
      error: null,
      stateChangedAt: new Date(),
    });
    build.logs += `\n♻️ Deployment ${reason}\n`;
    await this.persist(build);
    this.logger.log(`Deployment ${build.id} ${reason}`);
  }

  private async lifecycle(build: Build, action: DeploymentAction): Promise<ActionOutcome> {
    const containerId = build.deployInfo.containerId;
    let outcome: ActionOutcome;

    switch (action) {
      case 'stop':
        await this.dockerService.stopContainer(containerId);
        outcome = { state: DeploymentState.STOPPED, status: 'exited', error: null };
        break;
      case 'start':
        await this.dockerService.startContainer(containerId);
        outcome = await this.sync.checkStillRunning(containerId);
        break;
      case 'restart':
        await this.dockerService.restartContainer(containerId);
        outcome = await this.sync.checkStillRunning(containerId);
        break;
      case 'delete':
        await this.dockerService.removeContainerIfExists(containerId);
        outcome = { state: DeploymentState.DELETED, status: 'removed', error: null };
        Object.assign(build.deployInfo, { containerId: null, url: null, portMappings: null });
        break;
      default:
        throw new Error(`Unknown action ${action}`);
    }

    Object.assign(build.deployInfo, { ...outcome, stateChangedAt: new Date() });
    build.logs += `\n🔁 ${action} → ${outcome.state}\n`;
    await this.persist(build);
    return outcome;
  }

  /** Something unexpected failed: record what Docker now reports instead of guessing */
  private async recordFailure(build: Build, action: DeploymentAction, message: string) {
    this.logger.error(`Deployment ${build.id}: ${action} failed: ${message}`);
    try {
      build.deployInfo.error = message;
      if (action === 'deploy') {
        build.steps.deploy.status = BuildStepStatus.FAILURE;
        build.steps.deploy.logs = message;
        build.logs += `\n\nDEPLOY ERROR: ${message}`;
      }
      await this.sync.syncState(build, true);
      if (TRANSITIONAL_STATES.includes(build.deployInfo.state)) {
        build.deployInfo.state = DeploymentState.FAILED;
      }
      await this.persist(build);
    } catch (updateError) {
      this.logger.error('Failed to record deployment failure:', updateError.message);
    }
  }
}
