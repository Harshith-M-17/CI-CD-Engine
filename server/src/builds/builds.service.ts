import { Injectable, Logger, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Build } from './schemas/build.schema';
import { StartBuildDto } from './dto/start-build.dto';
import { BuildConfigDto } from './dto/build-config.dto';
import { describeConfig, inspectRepo, resolveBuildConfig } from './build-config';
import { writeNodeDockerfile } from './node-dockerfile';
import { BuildStatus } from '../common/enums/build-status.enum';
import { BuildStepStatus } from '../common/enums/build-step-status.enum';
import { ArtifactStatus } from '../common/enums/artifact-status.enum';
import { GitService } from '../common/services/git.service';
import { DockerService, ROLE_LABEL } from '../common/services/docker.service';
import { imageNameForRepo, imageTagForBuild } from '../common/utils/image-naming';

type BuildStepName = 'clone' | 'build' | 'test';

const BUILD_STEPS: BuildStepName[] = ['clone', 'build', 'test'];
const DEFAULT_ARTIFACT_RETENTION = 5;
const INTERRUPTED_MESSAGE = 'Interrupted: the server restarted while this build was running';

/** Per-step limits; the git/docker process is killed when one is exceeded */
const DEFAULT_TIMEOUTS_MS = { clone: 5 * 60_000, build: 15 * 60_000, test: 10 * 60_000 };

@Injectable()
export class BuildsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(BuildsService.name);
  private readonly timeouts: typeof DEFAULT_TIMEOUTS_MS;

  constructor(
    @InjectModel(Build.name) private readonly buildModel: Model<Build>,
    private readonly gitService: GitService,
    private readonly dockerService: DockerService,
    private readonly config: ConfigService,
  ) {
    const ms = (key: string, fallback: number) => Number(this.config.get(key)) || fallback;
    this.timeouts = {
      clone: ms('CLONE_TIMEOUT_MS', DEFAULT_TIMEOUTS_MS.clone),
      build: ms('BUILD_TIMEOUT_MS', DEFAULT_TIMEOUTS_MS.build),
      test: ms('TEST_TIMEOUT_MS', DEFAULT_TIMEOUTS_MS.test),
    };
  }

  /**
   * Builds run inside this process, so a build still `in-progress` at startup was
   * killed by a restart and will never finish. Mark it failed so clients stop
   * treating it as active, and discard what it left behind: a half-built image,
   * its clone folder and any test container. (A job queue with a worker replaces
   * this in Phase 9.)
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

  /**
   * Start a new build process
   */
  async startBuild(startBuildDto: StartBuildDto, ownerId: string) {
    const { repoUrl, config } = startBuildDto;

    try {
      // Create a new build record in database
      const build = new this.buildModel({
        owner: ownerId,
        repoUrl,
        status: BuildStatus.IN_PROGRESS,
        logs: 'Build started...\n',
      });
      await build.save();

      this.logger.log(`Starting build for: ${repoUrl} (Build ID: ${build._id})`);

      // Process build asynchronously
      this.processBuildInBackground(build._id.toString(), repoUrl, config ?? {});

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
   * Background pipeline: clone → resolve settings → build the artifact image once
   * → test that exact image (by ID) → keep it as the build's deployable artifact.
   */
  private async processBuildInBackground(
    buildId: string,
    repoUrl: string,
    requested: BuildConfigDto,
  ) {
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

      tempDir = await this.gitService.cloneRepository(repoUrl, buildId, this.timeouts.clone);
      const commit = await this.gitService.getHeadCommit(tempDir);
      const commitLabel = `${commit.branch ?? 'default branch'} @ ${commit.sha ?? 'unknown commit'}`;

      build.commitSha = commit.sha;
      build.branch = commit.branch;
      build.steps.clone.status = BuildStepStatus.SUCCESS;
      build.steps.clone.logs = `Cloned ${commitLabel}`;
      build.logs += `Repository cloned: ${commitLabel}\n`;
      await build.save();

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
        throw new Error('Docker is not available. Please install Docker and ensure it is running.');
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
      await build.save();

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
  async findAll(ownerId: string) {
    try {
      const builds = await this.buildModel
        .find({ owner: ownerId })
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
  async findOne(id: string, ownerId: string) {
    // Another user's build is reported as not found: no hint that it exists
    const build = await this.buildModel.findOne({ _id: id, owner: ownerId }).exec();

    if (!build) {
      throw new NotFoundException('Build not found');
    }

    return {
      success: true,
      build,
    };
  }
}
