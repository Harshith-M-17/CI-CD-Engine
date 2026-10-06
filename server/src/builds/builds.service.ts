import {
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Build } from './schemas/build.schema';
import { StartBuildDto } from './dto/start-build.dto';
import { BuildStatus } from '../common/enums/build-status.enum';
import { BuildStepStatus } from '../common/enums/build-step-status.enum';
import { GitService } from '../common/services/git.service';
import { DockerService } from '../common/services/docker.service';

@Injectable()
export class BuildsService {
  private readonly logger = new Logger(BuildsService.name);

  constructor(
    @InjectModel(Build.name) private readonly buildModel: Model<Build>,
    private readonly gitService: GitService,
    private readonly dockerService: DockerService,
  ) {}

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
    let tempDir: string;
    const timeoutDuration = 600000; // 10 minutes timeout

    try {
      const build = await this.buildModel.findById(buildId);
      if (!build) {
        throw new Error('Build not found');
      }

      // Step 1: Clone repository with timeout
      build.steps.clone.status = BuildStepStatus.PENDING;
      build.logs += 'Cloning repository...\n';
      await build.save();

      const clonePromise = this.gitService.cloneRepository(repoUrl, buildId.toString());
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Clone operation timed out after 10 minutes')), timeoutDuration),
      );

      tempDir = await Promise.race([clonePromise, timeoutPromise]);

      build.steps.clone.status = BuildStepStatus.SUCCESS;
      build.steps.clone.logs = `Repository cloned successfully to: ${tempDir}`;
      build.logs += `Repository cloned to: ${tempDir}\n`;
      await build.save();

      // Step 2: Build Docker image
      build.steps.build.status = BuildStepStatus.PENDING;
      build.logs += 'Building Docker image...\n';
      await build.save();

      const imageName = `temp-build-${buildId.toString()}`;

      // Check if Docker is available
      const dockerAvailable = await this.dockerService.isDockerAvailable();
      if (!dockerAvailable) {
        throw new Error('Docker is not available. Please install Docker and ensure it is running.');
      }

      // Build with timeout
      const buildPromise = this.dockerService.buildDockerImage(tempDir, imageName);
      const buildTimeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Build operation timed out after 10 minutes')), timeoutDuration),
      );

      const buildResult = await Promise.race([buildPromise, buildTimeoutPromise]);

      build.steps.build.status = BuildStepStatus.SUCCESS;
      build.steps.build.logs = buildResult.logs;
      build.logs += `=== BUILD LOGS ===\n${buildResult.logs}\n\n`;
      await build.save();

      // Step 3: Run tests
      if (buildResult.hasTestScript) {
        build.steps.test.status = BuildStepStatus.PENDING;
        build.logs += 'Running tests...\n';
        await build.save();

        const testPromise = this.dockerService.runDockerTests(imageName, buildResult.hasTestScript);
        const testTimeoutPromise = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Test operation timed out after 10 minutes')), timeoutDuration),
        );

        const testLogs = await Promise.race([testPromise, testTimeoutPromise]);

        build.steps.test.status = BuildStepStatus.SUCCESS;
        build.steps.test.logs = testLogs;
        build.logs += `=== TEST LOGS ===\n${testLogs}\n\n`;
      } else {
        build.steps.test.status = BuildStepStatus.SKIPPED;
        build.steps.test.logs = 'No test script found in package.json - skipping tests';
        build.logs += '⚠️ No test script found - skipping tests\n';
      }

      build.status = BuildStatus.SUCCESS;
      await build.save();

      // Clean up Docker image
      await this.dockerService.cleanupDockerImage(imageName);

      this.logger.log(`Build completed: ${buildId} - Status: success`);
    } catch (error) {
      this.logger.error(`Build failed: ${buildId}`, error.message);

      try {
        const build = await this.buildModel.findById(buildId);
        if (build) {
          // Mark failed step based on which step was in progress
          if (build.steps.clone.status === BuildStepStatus.PENDING) {
            build.steps.clone.status = BuildStepStatus.FAILURE;
            build.steps.clone.logs = error.message;
          } else if (build.steps.build.status === BuildStepStatus.PENDING) {
            build.steps.build.status = BuildStepStatus.FAILURE;
            build.steps.build.logs = error.message;
          } else if (build.steps.test.status === BuildStepStatus.PENDING) {
            build.steps.test.status = BuildStepStatus.FAILURE;
            build.steps.test.logs = error.message;
          }

          build.status = BuildStatus.FAILED;
          build.logs += `\n\nERROR: ${error.message}`;
          await build.save();

          // Clean up Docker image if it exists
          if (build.steps.build.status === BuildStepStatus.SUCCESS || build.steps.test.status === BuildStepStatus.PENDING) {
            const imageName = `temp-build-${buildId}`;
            await this.dockerService.cleanupDockerImage(imageName);
          }
        }
      } catch (updateError) {
        this.logger.error('Failed to update build status:', updateError.message);
      }
    } finally {
      // Clean up temporary directory
      if (tempDir) {
        this.gitService.cleanupTempDir(tempDir);
      }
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
   * Get detailed information about a specific build
   */
  async findOne(id: string) {
    try {
      const build = await this.buildModel.findById(id).exec();

      if (!build) {
        throw new NotFoundException('Build not found');
      }

      return {
        success: true,
        build,
      };
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      this.logger.error('Error fetching build:', error.message);
      throw new Error(`Failed to fetch build: ${error.message}`);
    }
  }
}
