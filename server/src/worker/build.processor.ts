import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job, UnrecoverableError } from 'bullmq';
import { Model } from 'mongoose';
import { Build } from '../builds/schemas/build.schema';
import { describeConfig, inspectRepo, resolveBuildConfig } from '../builds/build-config';
import { writeNodeDockerfile } from '../builds/node-dockerfile';
import { BuildStatus } from '../common/enums/build-status.enum';
import { BuildStepStatus } from '../common/enums/build-step-status.enum';
import { ArtifactStatus } from '../common/enums/artifact-status.enum';
import { GitService } from '../common/services/git.service';
import { DockerService } from '../common/services/docker.service';
import { imageNameForRepo, imageTagForBuild } from '../common/utils/image-naming';
import { BUILD_QUEUE, BuildJobData } from '../queue/queue.constants';
import { TransientError } from '../queue/transient-error';
import { Project } from '../projects/schemas/project.schema';
import { DeploymentsService } from '../deployments/deployments.service';
import { EventsPublisher, LogStream } from '../events/events.publisher';

type BuildStepName = 'clone' | 'build' | 'test';

const BUILD_STEPS: BuildStepName[] = ['clone', 'build', 'test'];
const DEFAULT_ARTIFACT_RETENTION = 5;
/** Per-step limits; the git/docker process is killed when one is exceeded */
const DEFAULT_TIMEOUTS_MS = { clone: 5 * 60_000, build: 15 * 60_000, test: 10 * 60_000 };
// git errors that retrying cannot fix
const PERMANENT_CLONE_ERROR =
  /not found|could not read Username|Authentication failed|terminal prompts disabled|not our ref|couldn't find remote ref/i;

/**
 * Runs build jobs: clone → resolve settings → build the artifact image once →
 * test that exact image (by ID) → keep it as the build's deployable artifact.
 *
 * Jobs are delivered at least once (a retry, or a crashed worker's job being
 * re-queued), so every attempt starts from a clean slate.
 */
@Processor(BUILD_QUEUE, { autorun: false }) // started by WorkerBootstrapService after recovery
export class BuildProcessor extends WorkerHost {
  private readonly logger = new Logger(BuildProcessor.name);
  private readonly timeouts: typeof DEFAULT_TIMEOUTS_MS;
  /** Live output of the build currently being persisted (flushed before each save) */
  private readonly streams = new Map<string, LogStream>();

  constructor(
    @InjectModel(Build.name) private readonly buildModel: Model<Build>,
    @InjectModel(Project.name) private readonly projectModel: Model<Project>,
    private readonly gitService: GitService,
    private readonly dockerService: DockerService,
    private readonly config: ConfigService,
    private readonly deployments: DeploymentsService,
    private readonly events: EventsPublisher,
  ) {
    super();
    const ms = (key: string, fallback: number) => Number(this.config.get(key)) || fallback;
    this.timeouts = {
      clone: ms('CLONE_TIMEOUT_MS', DEFAULT_TIMEOUTS_MS.clone),
      build: ms('BUILD_TIMEOUT_MS', DEFAULT_TIMEOUTS_MS.build),
      test: ms('TEST_TIMEOUT_MS', DEFAULT_TIMEOUTS_MS.test),
    };
  }

  async process(job: Job<BuildJobData>): Promise<{ imageRef: string }> {
    const { buildId, repoUrl, config: requested, branch, commitSha } = job.data;
    const attempt = job.attemptsMade + 1;
    const maxAttempts = job.opts.attempts ?? 1;

    let tempDir: string;
    let currentStep: BuildStepName | null = null;
    // An image that exists but is not (yet) a valid artifact; removed if the attempt fails
    let imageToDiscard: string | null = null;

    try {
      const build = await this.buildModel.findById(buildId);
      if (!build) {
        throw new UnrecoverableError('Build no longer exists');
      }
      // Already finalised (e.g. the API gave up queuing it and marked it failed): do not run
      if ([BuildStatus.SUCCESS, BuildStatus.FAILED].includes(build.status)) {
        this.logger.warn(`Skipping job for build ${buildId}: already ${build.status}`);
        return { imageRef: build.artifact?.imageRef };
      }
      const output = this.events.logStream(build);
      this.streams.set(buildId, output);
      this.resetForAttempt(build, attempt, maxAttempts);
      this.logger.log(`Build ${buildId}: attempt ${attempt}/${maxAttempts} (job ${job.id})`);

      // Step 1: Clone repository and record exactly which commit we got
      currentStep = 'clone';
      await this.markStepRunning(build, 'clone', 'Cloning repository...');

      try {
        tempDir = await this.gitService.cloneRepository(
          repoUrl,
          buildId,
          this.timeouts.clone,
          { branch, commitSha },
          output.write,
        );
      } catch (error) {
        throw PERMANENT_CLONE_ERROR.test(error.message) ? error : new TransientError(error.message);
      }
      const commit = await this.gitService.getHeadCommit(tempDir);
      if (commitSha && commit.sha !== commitSha) {
        throw new Error(`Checked out ${commit.sha}, expected the pushed commit ${commitSha}`);
      }
      // A detached checkout of an exact commit has no branch name; the request knows it
      const branchName = branch ?? commit.branch;
      const commitLabel = `${branchName ?? 'default branch'} @ ${commit.sha ?? 'unknown commit'}`;

      build.commitSha = commit.sha;
      build.branch = branchName;
      build.steps.clone.status = BuildStepStatus.SUCCESS;
      build.steps.clone.logs = `Cloned ${commitLabel}`;
      build.logs += `Repository cloned: ${commitLabel}\n`;
      await this.persist(build);

      // Step 2: Resolve settings, then build the artifact image (the only docker build)
      currentStep = 'build';
      const facts = inspectRepo(tempDir);
      const { config, sources } = resolveBuildConfig(requested, facts);
      build.config = config;

      const imageName = imageNameForRepo(repoUrl);
      const imageTag = imageTagForBuild(buildId, commit.sha);
      const imageRef = `${imageName}:${imageTag}`;
      build.artifact.imageName = imageName;
      build.artifact.imageTag = imageTag;
      build.artifact.imageRef = imageRef;
      build.logs += `${describeConfig(config, sources, requested)}\n`;
      await this.markStepRunning(build, 'build', `Building Docker image ${imageRef}...`);

      if (!(await this.dockerService.isDockerAvailable())) {
        throw new TransientError('Docker is not available. Is the Docker daemon running?');
      }

      const dockerfile =
        config.runtime === 'node'
          ? await writeNodeDockerfile(tempDir, config, facts)
          : 'Dockerfile';

      imageToDiscard = imageRef;
      const buildLogs = await this.dockerService.buildImage({
        contextDir: tempDir,
        dockerfile,
        imageRef,
        labels: {
          'org.opencontainers.image.source': repoUrl,
          'org.opencontainers.image.revision': commit.sha ?? 'unknown',
          'dev.deployforge.build-id': buildId,
        },
        timeoutMs: this.timeouts.build,
        onOutput: output.write,
      });

      // The tag is a movable label; the content-addressed ID is what we test and deploy
      const image = await this.dockerService.inspectImage(imageRef);
      if (!image) {
        throw new Error(`Image ${imageRef} was not found after building`);
      }
      build.artifact.imageId = image.id;
      build.artifact.sizeBytes = image.sizeBytes;

      build.steps.build.status = BuildStepStatus.SUCCESS;
      build.steps.build.logs = buildLogs;
      build.logs += `=== BUILD LOGS ===\n${buildLogs}\nBuilt ${imageRef} (${image.id})\n\n`;
      await this.persist(build);

      // Step 3: Run tests inside the exact image that will be deployed
      if (config.testCommand) {
        currentStep = 'test';
        await this.markStepRunning(
          build,
          'test',
          `Running tests (${config.testCommand}) in image ${image.id}...`,
        );

        const testLogs = await this.dockerService.runTests({
          image: image.id,
          testCommand: config.testCommand,
          buildId,
          timeoutMs: this.timeouts.test,
          onOutput: output.write,
        });

        build.steps.test.status = BuildStepStatus.SUCCESS;
        build.steps.test.logs = testLogs;
        build.logs += `=== TEST LOGS ===\n${testLogs}\n\n`;
      } else {
        const reason =
          sources.testCommand === 'configured'
            ? 'Tests disabled in build settings'
            : 'No test script found in package.json';
        build.steps.test.status = BuildStepStatus.SKIPPED;
        build.steps.test.logs = `${reason} - skipping tests`;
        build.logs += `⚠️ ${reason} - skipping tests\n`;
      }

      // The image passed: keep it as this build's deployable artifact
      currentStep = null;
      imageToDiscard = null;
      build.artifact.status = ArtifactStatus.AVAILABLE;
      build.artifact.createdAt = new Date();
      build.status = BuildStatus.SUCCESS;
      build.logs += `📦 Artifact available: ${imageRef}\n`;
      await this.persist(build);

      this.logger.log(`Build completed: ${buildId} - artifact ${imageRef}`);
      await this.pruneOldArtifacts(imageName);
      await this.autoDeploy(build);
      return { imageRef };
    } catch (error) {
      if (imageToDiscard) {
        await this.dockerService.cleanupDockerImage(imageToDiscard);
      }

      // Transient failure with attempts left: record it and let BullMQ retry after a backoff
      if (error instanceof TransientError && attempt < maxAttempts) {
        await this.markForRetry(buildId, currentStep, error.message, attempt, maxAttempts);
        throw error;
      }

      this.logger.error(`Build failed: ${buildId}`, error.message);
      await this.markBuildFailed(buildId, currentStep, error.message);
      // Tell BullMQ not to retry: running it again would fail the same way
      throw error instanceof UnrecoverableError ? error : new UnrecoverableError(error.message);
    } finally {
      await this.streams.get(buildId)?.flush();
      this.streams.delete(buildId);
      if (tempDir) {
        this.gitService.cleanupTempDir(tempDir);
      }
    }
  }

  /**
   * Save + tell the browser. Buffered live output is flushed first, so viewers get
   * the log lines before the status change that follows them.
   */
  private async persist(build: Build) {
    await this.streams.get(build.id)?.flush();
    await build.save();
    await this.events.publishBuild(build);
  }

  /**
   * Project builds deploy automatically when the project says so. Uses the same
   * claim + queue path as a manual deploy, so all its safeguards apply. A failure
   * here never fails the build: the artifact is still good and can be deployed by hand.
   */
  private async autoDeploy(build: Build) {
    if (!build.project) {
      return;
    }
    const project = await this.projectModel.findById(build.project).select('autoDeploy name');
    if (!project?.autoDeploy) {
      return;
    }
    try {
      build.logs += `🚀 Auto-deploy queued (project ${project.name})\n`;
      await this.persist(build);
      await this.deployments.create({ buildId: build.id }, build.owner.toString(), {
        trigger: 'auto',
      });
    } catch (error) {
      this.logger.warn(`Auto-deploy of ${build.id} not queued: ${error.message}`);
    }
  }

  /** Every attempt starts clean: earlier attempts may have left partial state */
  private resetForAttempt(build: Build, attempt: number, maxAttempts: number) {
    build.status = BuildStatus.IN_PROGRESS;
    for (const step of BUILD_STEPS) {
      build.steps[step].status = BuildStepStatus.PENDING;
      build.steps[step].logs = '';
    }
    build.artifact.status = ArtifactStatus.PENDING;
    if (attempt > 1) {
      build.logs += `\n🔁 Attempt ${attempt}/${maxAttempts}\n`;
    }
  }

  private async markStepRunning(build: Build, step: BuildStepName, message: string) {
    build.steps[step].status = BuildStepStatus.RUNNING;
    build.logs += `${message}\n`;
    await this.persist(build);
  }

  private async markForRetry(
    buildId: string,
    step: BuildStepName | null,
    message: string,
    attempt: number,
    maxAttempts: number,
  ) {
    const delaySeconds = 10 * 2 ** (attempt - 1); // matches the exponential backoff
    const build = await this.buildModel.findById(buildId);
    if (!build) {
      return;
    }
    if (step) {
      build.steps[step].status = BuildStepStatus.FAILURE;
      build.steps[step].logs = message;
    }
    build.status = BuildStatus.QUEUED;
    build.logs += `\n⚠️ Attempt ${attempt}/${maxAttempts} failed: ${message}\nRetrying in ${delaySeconds}s...\n`;
    await this.persist(build);
    this.logger.warn(`Build ${buildId}: attempt ${attempt} failed, retrying in ${delaySeconds}s`);
  }

  /**
   * Mark the step that was running as failed. Later steps stay `pending`
   * (never started), so the UI does not show them as in progress.
   */
  private async markBuildFailed(buildId: string, step: BuildStepName | null, message: string) {
    try {
      const build = await this.buildModel.findById(buildId);
      if (!build) {
        return;
      }
      if (step) {
        build.steps[step].status = BuildStepStatus.FAILURE;
        build.steps[step].logs = message;
      }
      build.status = BuildStatus.FAILED;
      build.artifact.status = ArtifactStatus.FAILED;
      build.logs += `\n\nERROR: ${message}`;
      await this.persist(build);
    } catch (updateError) {
      this.logger.error('Failed to update build status:', updateError.message);
    }
  }

  /**
   * Retention policy: keep the newest N available artifacts per image name and
   * remove older ones (N = ARTIFACT_RETENTION, default 5). The retention window
   * is also the rollback window. `docker rmi` without --force refuses to remove
   * an image a container still uses, so running deployments are never broken.
   */
  private async pruneOldArtifacts(imageName: string) {
    const configured = parseInt(this.config.get<string>('ARTIFACT_RETENTION') ?? '', 10);
    const keep = Number.isNaN(configured) ? DEFAULT_ARTIFACT_RETENTION : Math.max(1, configured);

    try {
      const stale = await this.buildModel
        .find({ 'artifact.imageName': imageName, 'artifact.status': ArtifactStatus.AVAILABLE })
        .sort({ createdAt: -1 })
        .skip(keep);

      for (const build of stale) {
        const result = await this.dockerService.removeImage(build.artifact.imageRef);
        if (result === 'in-use') {
          continue; // a container still runs from it; try again after a later build
        }
        build.artifact.status = ArtifactStatus.DELETED;
        build.logs += `\n🧹 Artifact ${build.artifact.imageRef} removed by retention policy (keeping newest ${keep})\n`;
        await this.persist(build);
        this.logger.log(`Pruned artifact ${build.artifact.imageRef}`);
      }
    } catch (error) {
      // Retention is housekeeping: never fail a successful build because of it
      this.logger.error(`Artifact retention failed for ${imageName}:`, error.message);
    }
  }
}
