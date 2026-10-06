import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isValidObjectId } from 'mongoose';
import { Project } from '../projects/schemas/project.schema';
import { Build } from '../builds/schemas/build.schema';
import { BuildsService } from '../builds/builds.service';
import { BuildStatus } from '../common/enums/build-status.enum';
import { normalizeRepoUrl, verifyGithubSignature } from './github-signature';
import { SecretBoxService } from '../common/crypto/secret-box.service';
import { webhookContext } from '../projects/projects.service';

const COMMIT_SHA = /^[0-9a-f]{40}$/;

export interface GithubDelivery {
  event: string | undefined;
  deliveryId: string | undefined;
  signature: string | undefined;
  contentType: string | undefined;
  rawBody: Buffer | undefined;
  payload: any;
}

/**
 * Turns a GitHub push into a build. Order matters: authenticate first (HMAC),
 * then filter, then deduplicate, and only then do work. Heavy lifting happens in
 * the worker; this only records and queues, so GitHub gets an answer fast
 * (it gives up after 10 seconds).
 */
@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);

  constructor(
    @InjectModel(Project.name) private readonly projectModel: Model<Project>,
    @InjectModel(Build.name) private readonly buildModel: Model<Build>,
    private readonly buildsService: BuildsService,
    private readonly secretBox: SecretBoxService,
  ) {}

  /** Stored encrypted; secrets from before encryption are migrated at API startup */
  private webhookSecret(project: Project): string | undefined {
    const stored = project.webhookSecret;
    try {
      return this.secretBox.isEncrypted(stored)
        ? this.secretBox.decrypt(stored, webhookContext(project.id))
        : stored;
    } catch {
      return undefined; // undecryptable (e.g. wrong key): treat as a bad signature
    }
  }

  async handleGithub(projectId: string, delivery: GithubDelivery) {
    if (!delivery.contentType?.includes('application/json')) {
      throw new UnsupportedMediaTypeException('Set the webhook content type to application/json');
    }

    // 1. Authenticate. An unknown project gets the same answer as a bad signature,
    //    so the endpoint cannot be used to discover which project IDs exist.
    const project = isValidObjectId(projectId)
      ? await this.projectModel.findById(projectId).select('+webhookSecret')
      : null;
    if (
      !project ||
      !verifyGithubSignature(this.webhookSecret(project), delivery.rawBody, delivery.signature)
    ) {
      this.logger.warn(`Rejected webhook for ${projectId}: bad signature or unknown project`);
      throw new UnauthorizedException('Invalid signature');
    }

    // 2. Filter
    const { event, deliveryId, payload } = delivery;
    if (event === 'ping') {
      return { status: 'ok', message: 'pong' }; // sent by GitHub when the webhook is created
    }
    if (event !== 'push') {
      return { status: 'ignored', reason: `event "${event}" is not handled` };
    }
    if (!deliveryId) {
      throw new BadRequestException('Missing X-GitHub-Delivery header');
    }
    if (normalizeRepoUrl(payload?.repository?.html_url) !== normalizeRepoUrl(project.repoUrl)) {
      throw new BadRequestException('The push is for a different repository than this project');
    }
    if (payload.ref !== `refs/heads/${project.branch}`) {
      return {
        status: 'ignored',
        reason: `${payload.ref} is not the configured branch (${project.branch})`,
      };
    }
    if (payload.deleted || !COMMIT_SHA.test(payload.after ?? '')) {
      return { status: 'ignored', reason: 'branch deletion or missing commit' };
    }

    // 3. Deduplicate: the same commit already built (or building) for this project
    const existing = await this.buildModel
      .findOne({
        project: project._id,
        'trigger.commitSha': payload.after,
        status: { $in: [BuildStatus.QUEUED, BuildStatus.IN_PROGRESS, BuildStatus.SUCCESS] },
      })
      .select('_id');
    if (existing) {
      return { status: 'skipped', reason: 'this commit is already built', buildId: existing.id };
    }

    // 4. Record + queue. A redelivery (same X-GitHub-Delivery) hits the unique index.
    try {
      const result = await this.buildsService.createBuild({
        ownerId: project.owner.toString(),
        projectId: project.id,
        repoUrl: project.repoUrl,
        branch: project.branch,
        commitSha: payload.after,
        config: project.buildConfig,
        trigger: {
          source: 'webhook',
          deliveryId,
          ref: payload.ref,
          pusher:
            typeof payload.pusher?.name === 'string' ? payload.pusher.name.slice(0, 100) : null,
          message:
            typeof payload.head_commit?.message === 'string'
              ? payload.head_commit.message.split('\n')[0].slice(0, 200)
              : null,
        },
      });
      this.logger.log(
        `Push ${payload.after.slice(0, 7)} to ${project.name}: build ${result.buildId}`,
      );
      return { status: 'queued', buildId: result.buildId };
    } catch (error) {
      if (error.code === 11000) {
        return { status: 'duplicate', reason: 'this delivery was already processed' };
      }
      throw error;
    }
  }
}
