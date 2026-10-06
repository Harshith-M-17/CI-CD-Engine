import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Model } from 'mongoose';
import { Build } from '../builds/schemas/build.schema';
import { BuildStatus } from '../common/enums/build-status.enum';
import { BuildStepStatus } from '../common/enums/build-step-status.enum';
import { ArtifactStatus } from '../common/enums/artifact-status.enum';
import { DeploymentState, TRANSITIONAL_STATES } from '../common/enums/deployment-state.enum';
import { GitService } from '../common/services/git.service';
import { DockerService, ROLE_LABEL } from '../common/services/docker.service';
import { DeploymentSyncService } from '../deployments/deployment-sync.service';
import { BUILD_QUEUE, DEPLOYMENT_QUEUE } from '../queue/queue.constants';
import { BuildProcessor } from './build.processor';
import { DeploymentProcessor } from './deployment.processor';

/** Job states in which BullMQ will still (re)process the job */
const LIVE_JOB_STATES = ['waiting', 'active', 'delayed', 'prioritized', 'waiting-children'];
const LOST_MESSAGE = 'Lost: its queued job no longer exists (was Redis data lost?)';

/**
 * Startup sequence for the worker process:
 * 1. recovery: anything marked running/queued in MongoDB whose job no longer
 *    exists in Redis is failed (a job that still exists — even one a crashed
 *    worker was running — is left to BullMQ, which re-queues stalled jobs);
 * 2. sweep leftovers of crashed runs (clone folders, test containers);
 * 3. only then start consuming jobs.
 *
 * Assumes one worker process (with concurrency inside it); several worker
 * processes would need the sweep restricted to their own leftovers.
 */
@Injectable()
export class WorkerBootstrapService implements OnApplicationBootstrap {
  private readonly logger = new Logger('Worker');

  constructor(
    @InjectModel(Build.name) private readonly buildModel: Model<Build>,
    @InjectQueue(BUILD_QUEUE) private readonly buildQueue: Queue,
    @InjectQueue(DEPLOYMENT_QUEUE) private readonly deploymentQueue: Queue,
    private readonly buildProcessor: BuildProcessor,
    private readonly deploymentProcessor: DeploymentProcessor,
    private readonly gitService: GitService,
    private readonly dockerService: DockerService,
    private readonly sync: DeploymentSyncService,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap() {
    await this.recoverBuilds();
    await this.recoverDeployments();
    await this.sweepLeftovers();

    const buildConcurrency = Number(this.config.get('BUILD_CONCURRENCY')) || 2;
    const deployConcurrency = Number(this.config.get('DEPLOY_CONCURRENCY')) || 4;
    this.start(this.buildProcessor, buildConcurrency);
    this.start(this.deploymentProcessor, deployConcurrency);
    this.logger.log(
      `Consuming jobs: builds ×${buildConcurrency}, deployments ×${deployConcurrency}`,
    );
  }

  private start(processor: BuildProcessor | DeploymentProcessor, concurrency: number) {
    const { worker } = processor;
    worker.concurrency = concurrency; // how many jobs this process runs at once
    worker.on('failed', (job, error) =>
      this.logger.warn(`Job ${job?.id} (${job?.name}) failed: ${error.message.split('\n')[0]}`),
    );
    worker.run().catch((error) => this.logger.error(`Worker stopped: ${error.message}`));
  }

  private async isLive(queue: Queue, jobId: string | null | undefined) {
    const job = jobId ? await queue.getJob(jobId) : null;
    return job ? LIVE_JOB_STATES.includes(await job.getState()) : false;
  }

  private async recoverBuilds() {
    const open = await this.buildModel.find({
      status: { $in: [BuildStatus.QUEUED, BuildStatus.IN_PROGRESS] },
    });
    let lost = 0;
    for (const build of open) {
      if (await this.isLive(this.buildQueue, build.id)) {
        continue;
      }
      const step = (['clone', 'build', 'test'] as const).find((name) =>
        [BuildStepStatus.RUNNING, BuildStepStatus.PENDING].includes(build.steps[name].status),
      );
      if (step) {
        build.steps[step].status = BuildStepStatus.FAILURE;
        build.steps[step].logs = LOST_MESSAGE;
      }
      build.status = BuildStatus.FAILED;
      build.artifact.status = ArtifactStatus.FAILED;
      build.logs += `\n\nERROR: ${LOST_MESSAGE}`;
      await build.save();
      if (build.artifact.imageRef) {
        await this.dockerService.cleanupDockerImage(build.artifact.imageRef);
      }
      lost++;
    }
    if (lost > 0) {
      this.logger.warn(`Marked ${lost} build(s) without a queued job as failed`);
    }
  }

  private async recoverDeployments() {
    const stuck = await this.buildModel.find({
      'deployInfo.state': { $in: TRANSITIONAL_STATES },
    });
    for (const build of stuck) {
      if (await this.isLive(this.deploymentQueue, build.deployInfo.jobId)) {
        continue;
      }
      build.deployInfo.error = LOST_MESSAGE;
      if (build.steps.deploy.status === BuildStepStatus.RUNNING) {
        build.steps.deploy.status = BuildStepStatus.FAILURE;
        build.steps.deploy.logs = LOST_MESSAGE;
      }
      // Whatever the job did or did not do, Docker knows the real state
      await this.sync.syncState(build, true).catch(() => undefined);
      if (TRANSITIONAL_STATES.includes(build.deployInfo.state)) {
        build.deployInfo.state = DeploymentState.FAILED;
      }
      await build.save();
      this.logger.warn(`Recovered deployment ${build.id} without a queued job`);
    }
  }

  private async sweepLeftovers() {
    const folders = this.gitService.sweepWorkspace();
    if (folders > 0) {
      this.logger.warn(`Removed ${folders} leftover clone folder(s)`);
    }
    try {
      const containers = await this.dockerService.removeContainersByLabel(`${ROLE_LABEL}=test`);
      if (containers > 0) {
        this.logger.warn(`Removed ${containers} leftover test container(s)`);
      }
    } catch (error) {
      this.logger.warn(`Could not check for leftover test containers: ${error.message}`);
    }
  }
}
