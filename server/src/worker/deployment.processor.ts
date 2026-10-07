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
import { Project } from '../projects/schemas/project.schema';
import { envContext } from '../projects/projects.service';
import { SecretBoxService } from '../common/crypto/secret-box.service';
import { maskSecrets } from '../common/crypto/secret-box';
import {
  DEFAULT_STARTUP_TIMEOUT_SECONDS,
  HealthCheckService,
} from '../deployments/health-check.service';
import { DeploymentHistoryService } from '../deployments/deployment-history.service';

interface DeploySettings {
  env: Record<string, string>;
  /** Values to mask in any output we store or show */
  secrets: string[];
  healthCheckPath: string | null;
  timeoutMs: number;
}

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
    @InjectModel(Project.name) private readonly projectModel: Model<Project>,
    private readonly dockerService: DockerService,
    private readonly sync: DeploymentSyncService,
    private readonly events: EventsPublisher,
    private readonly health: HealthCheckService,
    private readonly secretBox: SecretBoxService,
    private readonly history: DeploymentHistoryService,
  ) {
    super();
  }

  /** Save + tell the browser + keep the version history in step */
  private async persist(build: Build) {
    await build.save();
    await this.events.publishBuild(build);
    await this.history.syncFromBuild(build);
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
   * is gone, fail instead of silently rebuilding. The deployment only counts as
   * running once the app answers its HTTP health check.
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

    const settings = await this.deploySettings(build);
    // Replaces any container left by a previous deploy of this build
    const containerName = `platform-${buildId}`;
    // Builds from before Phase 3 have no stored config; they were built for port 3000
    const containerPort = build.config?.containerPort ?? DEFAULT_CONTAINER_PORT;
    const run = await this.dockerService.runContainer({
      image: imageId,
      containerName,
      containerPort,
      buildId,
      env: settings.env,
    });
    // The same-named container from an earlier deploy of this build is gone now
    await this.history.replaceOtherVersionsOfBuild(build, build.deployInfo.deploymentId);

    // Record exactly which artifact is running, and which variables (names only) it got
    build.deployInfo = {
      url: run.url,
      containerId: run.containerId,
      containerName,
      status: 'running',
      state: DeploymentState.HEALTH_CHECKING,
      error: null,
      jobId: build.deployInfo.jobId,
      requestedAt,
      deploymentId: build.deployInfo.deploymentId,
      stateChangedAt: new Date(),
      containerPort,
      hostPort: run.hostPort || null,
      portMappings: run.portMappings || null,
      deployedAt: new Date(),
      imageRef,
      imageId,
      commitSha: build.commitSha,
      envKeys: Object.keys(settings.env),
      health: null,
    };
    const outcome = await this.checkHealth(build, settings);
    Object.assign(build.deployInfo, { ...outcome, stateChangedAt: new Date() });

    if (outcome.state === DeploymentState.FAILED) {
      build.steps.deploy.status = BuildStepStatus.FAILURE;
      build.steps.deploy.logs = outcome.error;
      build.logs += `\n\nDEPLOY ERROR: ${outcome.error}`;
    } else {
      const { httpStatus, latencyMs, path } = build.deployInfo.health;
      build.steps.deploy.status = BuildStepStatus.SUCCESS;
      build.steps.deploy.logs = `Deployed ${imageRef} at ${run.url} (healthy: GET ${path} → ${httpStatus} in ${latencyMs} ms)`;
      build.logs +=
        `\n\n=== DEPLOY ===\nArtifact: ${imageRef} (${imageId})\n` +
        `Deployed at: ${run.url}\nContainer: ${run.containerId}\n` +
        `Health: GET ${path} → HTTP ${httpStatus} in ${latencyMs} ms\n`;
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
      await this.history.markReplaced(build, newer.deployInfo.deploymentId, false);
      await this.retire(build, `superseded by the newer deploy of build ${newer.id}`);
      return { state: DeploymentState.DELETED, status: 'removed', error: null };
    }

    const isRollback = (await this.history.kindOf(build.deployInfo.deploymentId)) === 'rollback';
    for (const old of others) {
      // An old deployment with its own action in flight is left for that action to finish
      if (!TRANSITIONAL_STATES.includes(old.deployInfo.state)) {
        await this.history.markReplaced(old, build.deployInfo.deploymentId, isRollback);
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
        outcome = await this.checkHealth(build, await this.deploySettings(build));
        break;
      case 'restart':
        await this.dockerService.restartContainer(containerId);
        outcome = await this.checkHealth(build, await this.deploySettings(build));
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

  /**
   * Settings for running a build's container. Env vars are decrypted only here,
   * at deploy time in the worker: they never travel through Redis job data.
   */
  private async deploySettings(build: Build): Promise<DeploySettings> {
    const project = build.project
      ? await this.projectModel
          .findById(build.project)
          .select('+envVars healthCheckPath startupTimeoutSeconds')
      : null;
    const env: Record<string, string> = {};
    for (const variable of project?.envVars ?? []) {
      env[variable.key] = this.secretBox.decrypt(
        variable.value,
        envContext(project.id, variable.key),
      );
    }
    return {
      env,
      secrets: (project?.envVars ?? []).filter((v) => v.secret).map((v) => env[v.key]),
      healthCheckPath: project?.healthCheckPath ?? null,
      timeoutMs: (project?.startupTimeoutSeconds ?? DEFAULT_STARTUP_TIMEOUT_SECONDS) * 1000,
    };
  }

  /**
   * health-checking → running, or → failed. An unhealthy container is stopped
   * (it is not serving anyway), and its output is kept for the error message with
   * every secret value masked.
   */
  private async checkHealth(build: Build, settings: DeploySettings): Promise<ActionOutcome> {
    const { containerId, hostPort } = build.deployInfo;
    build.deployInfo.state = DeploymentState.HEALTH_CHECKING;
    build.deployInfo.stateChangedAt = new Date();
    await this.persist(build);

    const result = await this.health.waitUntilHealthy({
      containerId,
      baseUrl: `http://127.0.0.1:${hostPort}`,
      path: settings.healthCheckPath,
      timeoutMs: settings.timeoutMs,
    });
    build.deployInfo.health = {
      status: result.healthy ? 'healthy' : 'unhealthy',
      path: result.path,
      httpStatus: result.httpStatus,
      latencyMs: result.latencyMs,
      attempts: result.attempts,
      error: result.error,
      checkedAt: new Date(),
    };
    if (result.healthy) {
      return { state: DeploymentState.RUNNING, status: 'running', error: null };
    }

    const logs = maskSecrets(
      await this.dockerService.getContainerLogs(containerId),
      settings.secrets,
    );
    if (!result.exited) {
      await this.dockerService.stopContainer(containerId, 5).catch(() => undefined);
    }
    return {
      state: DeploymentState.FAILED,
      status: 'exited',
      error: `Health check failed: ${result.error}. Last log lines:\n${logs.trim()}`,
    };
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
