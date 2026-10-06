import { Injectable, Logger, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Build } from './schemas/build.schema';
import { StartBuildDto } from './dto/start-build.dto';
import { BuildStatus } from '../common/enums/build-status.enum';
import { BuildStepStatus } from '../common/enums/build-step-status.enum';
import { ArtifactStatus } from '../common/enums/artifact-status.enum';
import { GitService } from '../common/services/git.service';
import { DockerService } from '../common/services/docker.service';
import { withTimeout } from '../common/utils/with-timeout';
import { imageNameForRepo, imageTagForBuild } from '../common/utils/image-naming';

type BuildStepName = 'clone' | 'build' | 'test';

const BUILD_STEPS: BuildStepName[] = ['clone', 'build', 'test'];
const STEP_TIMEOUT_MS = 600000; // 10 minutes per step
const DEFAULT_ARTIFACT_RETENTION = 5;
const INTERRUPTED_MESSAGE = 'Interrupted: the server restarted while this build was running';

@Injectable()
export class BuildsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(BuildsService.name);

  constructor(
    @InjectModel(Build.name) private readonly buildModel: Model<Build>,
    private readonly gitService: GitService,
    private readonly dockerService: DockerService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Builds run inside this process, so a build still `in-progress` at startup was
   * killed by a restart and will never finish. Mark it failed so clients stop
   * treating it as active, and discard any half-built image. (A job queue with a
   * worker replaces this in Phase 9.)
   */
  async onApplicationBootstrap() {
    const interrupted = await this.buildModel.find({ status: BuildStatus.IN_PROGRESS });

    for (const build of interrupted) {
      // The first unfinished step is the one that was running
      const step = BUILD_STEPS.find((name) =>
        [BuildStepStatus.RUNNING, BuildStepStatus.PENDING].includes(build.steps[name].status),
      );
      if (step) {
        build.steps[step].status = BuildStepStatus.FAILURE;
        build.steps[step].logs = INTERRUPTED_MESSAGE;
      }
      build.status = BuildStatus.FAILED;
      build.artifact.status = ArtifactStatus.FAILED;
      build.logs += `\n\nERROR: ${INTERRUPTED_MESSAGE}`;
      await build.save();

      if (build.artifact.imageRef) {
        await this.dockerService.cleanupDockerImage(build.artifact.imageRef);
      }
    }

    if (interrupted.length > 0) {
      this.logger.warn(`Marked ${interrupted.length} interrupted build(s) as failed`);
    }
  }

  /**
   * Start a new build process
   */
  async startBuild(startBuildDto: StartBuildDto) {
    const { repoUrl } = startBuildDto;

    try {
      // Create a new build record in database
      const build = new this.buildModel({
        repoUrl,
        status: BuildStatus.IN_PROGRESS,
        logs: 'Build started...\n',
      });
      await build.save();

      this.logger.log(`Starting build for: ${repoUrl} (Build ID: ${build._id})`);

      // Process build asynchronously
      this.processBuildInBackground(build._id.toString(), repoUrl);

      return {
        message: 'Build started',
        buildId: build._id,
        status: BuildStatus.IN_PROGRESS,
      };
    } catch (error) {
      this.logger.error('❌ Error starting build:', error.message);
      throw new Error(`Failed to start build: ${error.message}`);
    }
  }

  /**
   * Background pipeline: clone → build the artifact image once → test that exact
   * image (by ID) → keep it as the build's deployable artifact.
   */
  private async processBuildInBackground(buildId: string, repoUrl: string) {
    let tempDir: string;
    let currentStep: BuildStepName | null = null;
    // An image that exists but is not (yet) a valid artifact; removed if the build fails
    let imageToDiscard: string | null = null;

    try {
      const build = await this.buildModel.findById(buildId);
      if (!build) {
        throw new Error('Build not found');
      }

      // Step 1: Clone repository and record exactly which commit we got
      currentStep = 'clone';
      await this.markStepRunning(build, 'clone', 'Cloning repository...');

      tempDir = await withTimeout(
        this.gitService.cloneRepository(repoUrl, buildId),
        STEP_TIMEOUT_MS,
        'Clone operation timed out after 10 minutes',
      );
      const commit = await this.gitService.getHeadCommit(tempDir);
      const commitLabel = `${commit.branch ?? 'default branch'} @ ${commit.sha ?? 'unknown commit'}`;

      build.commitSha = commit.sha;
      build.branch = commit.branch;
      build.steps.clone.status = BuildStepStatus.SUCCESS;
      build.steps.clone.logs = `Cloned ${commitLabel}`;
      build.logs += `Repository cloned: ${commitLabel}\n`;
      await build.save();

      // Step 2: Build the artifact image (the only docker build for this code)
      currentStep = 'build';
      const imageName = imageNameForRepo(repoUrl);
      const imageTag = imageTagForBuild(buildId, commit.sha);
      const imageRef = `${imageName}:${imageTag}`;
      build.artifact.imageName = imageName;
      build.artifact.imageTag = imageTag;
      build.artifact.imageRef = imageRef;
      await this.markStepRunning(build, 'build', `Building Docker image ${imageRef}...`);

      if (!(await this.dockerService.isDockerAvailable())) {
        throw new Error('Docker is not available. Please install Docker and ensure it is running.');
      }

      imageToDiscard = imageRef;
      const buildResult = await withTimeout(
        this.dockerService.buildDockerImage(tempDir, imageRef, {
          'org.opencontainers.image.source': repoUrl,
          'org.opencontainers.image.revision': commit.sha ?? 'unknown',
          'dev.deployforge.build-id': buildId,
        }),
        STEP_TIMEOUT_MS,
        'Build operation timed out after 10 minutes',
      );

      // The tag is a movable label; the content-addressed ID is what we test and deploy
      const image = await this.dockerService.inspectImage(imageRef);
      if (!image) {
        throw new Error(`Image ${imageRef} was not found after building`);
      }
      build.artifact.imageId = image.id;
      build.artifact.sizeBytes = image.sizeBytes;

      build.steps.build.status = BuildStepStatus.SUCCESS;
      build.steps.build.logs = buildResult.logs;
      build.logs += `=== BUILD LOGS ===\n${buildResult.logs}\nBuilt ${imageRef} (${image.id})\n\n`;
      await build.save();

      // Step 3: Run tests inside the exact image that will be deployed
      if (buildResult.testCommand) {
        currentStep = 'test';
        await this.markStepRunning(
          build,
          'test',
          `Running tests (${buildResult.testCommand}) in image ${image.id}...`,
        );

        const testLogs = await withTimeout(
          this.dockerService.runDockerTests(image.id, buildResult.testCommand),
          STEP_TIMEOUT_MS,
          'Test operation timed out after 10 minutes',
        );

        build.steps.test.status = BuildStepStatus.SUCCESS;
        build.steps.test.logs = testLogs;
        build.logs += `=== TEST LOGS ===\n${testLogs}\n\n`;
      } else {
        build.steps.test.status = BuildStepStatus.SKIPPED;
        build.steps.test.logs = 'No test script found in package.json - skipping tests';
        build.logs += '⚠️ No test script found - skipping tests\n';
      }

      // The image passed: keep it as this build's deployable artifact
      currentStep = null;
      imageToDiscard = null;
      build.artifact.status = ArtifactStatus.AVAILABLE;
      build.artifact.createdAt = new Date();
      build.status = BuildStatus.SUCCESS;
      build.logs += `📦 Artifact available: ${imageRef}\n`;
      await build.save();

      this.logger.log(`Build completed: ${buildId} - artifact ${imageRef}`);

      await this.pruneOldArtifacts(imageName);
    } catch (error) {
      this.logger.error(`Build failed: ${buildId}`, error.message);
      await this.markBuildFailed(buildId, currentStep, error.message);
      if (imageToDiscard) {
        await this.dockerService.cleanupDockerImage(imageToDiscard);
      }
    } finally {
      if (tempDir) {
        this.gitService.cleanupTempDir(tempDir);
      }
    }
  }

  private async markStepRunning(build: Build, step: BuildStepName, message: string) {
    build.steps[step].status = BuildStepStatus.RUNNING;
    build.logs += `${message}\n`;
    await build.save();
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
      await build.save();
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
        await build.save();
        this.logger.log(`Pruned artifact ${build.artifact.imageRef}`);
      }
    } catch (error) {
      // Retention is housekeeping: never fail a successful build because of it
      this.logger.error(`Artifact retention failed for ${imageName}:`, error.message);
    }
  }

  /**
   * Get all builds (sorted by most recent first)
   */
  async findAll() {
    try {
      const builds = await this.buildModel
        .find()
        .sort({ createdAt: -1 })
        .select('repoUrl status commitSha branch artifact.status createdAt updatedAt')
        .limit(50) // Limit to last 50 builds
        .exec();

      return {
        success: true,
        count: builds.length,
        builds,
      };
    } catch (error) {
      this.logger.error('Error fetching builds:', error.message);
      throw new Error(`Failed to fetch builds: ${error.message}`);
    }
  }

  /**
   * Get detailed information about a specific build.
   * `id` is already validated as an ObjectId by ParseObjectIdPipe.
   */
  async findOne(id: string) {
    const build = await this.buildModel.findById(id).exec();

    if (!build) {
      throw new NotFoundException('Build not found');
    }

    return {
      success: true,
      build,
    };
  }
}
