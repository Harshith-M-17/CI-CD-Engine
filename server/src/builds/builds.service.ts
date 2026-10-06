import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Model } from 'mongoose';
import { Build } from './schemas/build.schema';
import { StartBuildDto } from './dto/start-build.dto';
import { BuildStatus } from '../common/enums/build-status.enum';
import { ArtifactStatus } from '../common/enums/artifact-status.enum';
import { addJob, BUILD_JOB_OPTIONS, BUILD_QUEUE, BuildJobData } from '../queue/queue.constants';

/**
 * API side of builds: records the build and hands it to the worker through the
 * queue. Nothing slow (git, docker) runs in the HTTP process any more; see
 * worker/build.processor.ts for the pipeline.
 */
@Injectable()
export class BuildsService {
  private readonly logger = new Logger(BuildsService.name);

  constructor(
    @InjectModel(Build.name) private readonly buildModel: Model<Build>,
    @InjectQueue(BUILD_QUEUE) private readonly buildQueue: Queue<BuildJobData>,
  ) {}

  /**
   * Record the build as `queued` and enqueue it. The job ID is the build ID, so
   * the same build can never be queued twice (BullMQ ignores a duplicate ID).
   */
  async startBuild(startBuildDto: StartBuildDto, ownerId: string) {
    const { repoUrl, config } = startBuildDto;

    const build = await this.buildModel.create({
      owner: ownerId,
      repoUrl,
      status: BuildStatus.QUEUED,
      logs: 'Build queued...\n',
    });
    const buildId = build._id.toString();

    try {
      await addJob(
        this.buildQueue,
        'build',
        { buildId, repoUrl, config: config ?? {} },
        { ...BUILD_JOB_OPTIONS, jobId: buildId },
      );
    } catch (error) {
      // Redis is down: fail visibly now instead of leaving a build queued forever
      this.logger.error(`Could not queue build ${buildId}: ${error.message}`);
      build.status = BuildStatus.FAILED;
      build.artifact.status = ArtifactStatus.FAILED;
      build.logs += `ERROR: could not queue the build (${error.message})\n`;
      await build.save();
      throw new ServiceUnavailableException('The build queue is unavailable; try again shortly');
    }

    this.logger.log(`Queued build ${buildId} for ${repoUrl}`);
    return { message: 'Build queued', buildId, status: BuildStatus.QUEUED };
  }

  /**
   * Get all builds (sorted by most recent first)
   */
  async findAll(ownerId: string) {
    const builds = await this.buildModel
      .find({ owner: ownerId })
      .sort({ createdAt: -1 })
      .select('repoUrl status commitSha branch artifact.status createdAt updatedAt')
      .limit(50) // Limit to last 50 builds
      .exec();

    return { success: true, count: builds.length, builds };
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
    return { success: true, build };
  }
}
