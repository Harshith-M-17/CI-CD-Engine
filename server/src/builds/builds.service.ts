import { Injectable, Logger, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Build } from './schemas/build.schema';
import { StartBuildDto } from './dto/start-build.dto';
import { BuildStatus } from '../common/enums/build-status.enum';
import { BuildStepStatus } from '../common/enums/build-step-status.enum';
import { GitService } from '../common/services/git.service';
import { DockerService } from '../common/services/docker.service';
import { withTimeout } from '../common/utils/with-timeout';

type BuildStepName = 'clone' | 'build' | 'test';

const BUILD_STEPS: BuildStepName[] = ['clone', 'build', 'test'];
const STEP_TIMEOUT_MS = 600000; // 10 minutes per step
const INTERRUPTED_MESSAGE = 'Interrupted: the server restarted while this build was running';

@Injectable()
export class BuildsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(BuildsService.name);

  constructor(
    @InjectModel(Build.name) private readonly buildModel: Model<Build>,
    private readonly gitService: GitService,
    private readonly dockerService: DockerService,
  ) {}

  /**
   * Builds run inside this process, so a build still `in-progress` at startup was
   * killed by a restart and will never finish. Mark it failed so clients stop
   * treating it as active. (A job queue with a worker replaces this in Phase 9.)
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
      build.logs += `\n\nERROR: ${INTERRUPTED_MESSAGE}`;
      await build.save();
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
   * Background process for building and testing
   */
  private async processBuildInBackground(buildId: string, repoUrl: string) {
    const imageName = `temp-build-${buildId}`;
    let tempDir: string;
    let currentStep: BuildStepName | null = null;
    let imageMayExist = false;

    try {
      const build = await this.buildModel.findById(buildId);
      if (!build) {
        throw new Error('Build not found');
      }

      // Step 1: Clone repository
      currentStep = 'clone';
      await this.markStepRunning(build, 'clone', 'Cloning repository...');

      tempDir = await withTimeout(
        this.gitService.cloneRepository(repoUrl, buildId),
        STEP_TIMEOUT_MS,
        'Clone operation timed out after 10 minutes',
      );

      build.steps.clone.status = BuildStepStatus.SUCCESS;
      build.steps.clone.logs = `Repository cloned successfully to: ${tempDir}`;
      build.logs += `Repository cloned to: ${tempDir}\n`;
      await build.save();

      // Step 2: Build Docker image
      currentStep = 'build';
      await this.markStepRunning(build, 'build', 'Building Docker image...');

      if (!(await this.dockerService.isDockerAvailable())) {
        throw new Error('Docker is not available. Please install Docker and ensure it is running.');
      }

      imageMayExist = true;
      const buildResult = await withTimeout(
        this.dockerService.buildDockerImage(tempDir, imageName),
        STEP_TIMEOUT_MS,
        'Build operation timed out after 10 minutes',
      );

      build.steps.build.status = BuildStepStatus.SUCCESS;
      build.steps.build.logs = buildResult.logs;
      build.logs += `=== BUILD LOGS ===\n${buildResult.logs}\n\n`;
      await build.save();

      // Step 3: Run tests inside the image that was just built
      if (buildResult.testCommand) {
        currentStep = 'test';
        await this.markStepRunning(build, 'test', `Running tests (${buildResult.testCommand})...`);

        const testLogs = await withTimeout(
          this.dockerService.runDockerTests(imageName, buildResult.testCommand),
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

      currentStep = null;
      build.status = BuildStatus.SUCCESS;
      await build.save();

      this.logger.log(`Build completed: ${buildId} - Status: success`);
    } catch (error) {
      this.logger.error(`Build failed: ${buildId}`, error.message);
      await this.markBuildFailed(buildId, currentStep, error.message);
    } finally {
      // The image is not kept yet: deploys rebuild it (artifact reuse is Phase 2)
      if (imageMayExist) {
        await this.dockerService.cleanupDockerImage(imageName);
      }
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
      build.logs += `\n\nERROR: ${message}`;
      await build.save();
    } catch (updateError) {
      this.logger.error('Failed to update build status:', updateError.message);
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
        .select('repoUrl status createdAt updatedAt')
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
