import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model, Types } from 'mongoose';
import { Project } from './schemas/project.schema';
import {
  CreateProjectDto,
  ENV_KEY,
  isReservedEnvKey,
  SetEnvVarDto,
  UpdateProjectDto,
} from './dto/project.dto';
import { SecretBoxService } from '../common/crypto/secret-box.service';
import { DeploymentsService } from '../deployments/deployments.service';
import { DeploymentHistoryService } from '../deployments/deployment-history.service';
import { DeploymentRecordStatus } from '../deployments/schemas/deployment.schema';
import { ArtifactStatus } from '../common/enums/artifact-status.enum';
import { Build } from '../builds/schemas/build.schema';
import { BuildsService } from '../builds/builds.service';
import { DeploymentState } from '../common/enums/deployment-state.enum';

@Injectable()
export class ProjectsService {
  constructor(
    @InjectModel(Project.name) private readonly projectModel: Model<Project>,
    @InjectModel(Build.name) private readonly buildModel: Model<Build>,
    private readonly buildsService: BuildsService,
    private readonly config: ConfigService,
    private readonly secretBox: SecretBoxService,
    private readonly deployments: DeploymentsService,
    private readonly history: DeploymentHistoryService,
  ) {}

  /** Returns the webhook secret this once; later reads never include it */
  async create(dto: CreateProjectDto, ownerId: string) {
    const secret = this.newSecret();
    const _id = new Types.ObjectId(); // known up front: it is part of the encryption context
    const project = await this.projectModel.create({
      _id,
      owner: ownerId,
      name: dto.name,
      repoUrl: dto.repoUrl,
      branch: dto.branch ?? 'main',
      autoDeploy: dto.autoDeploy ?? true,
      buildConfig: dto.config ?? {},
      healthCheckPath: dto.healthCheckPath ?? null,
      startupTimeoutSeconds: dto.startupTimeoutSeconds ?? 60,
      webhookSecret: this.secretBox.encrypt(secret, webhookContext(_id.toString())),
    });
    return { project: await this.view(project), webhook: this.webhookSetup(project, secret) };
  }

  async findAll(ownerId: string) {
    const projects = await this.projectModel.find({ owner: ownerId }).sort({ createdAt: -1 });
    return { projects: await Promise.all(projects.map((project) => this.view(project))) };
  }

  async findOne(id: string, ownerId: string) {
    return { project: await this.view(await this.get(id, ownerId)) };
  }

  async update(id: string, ownerId: string, dto: UpdateProjectDto) {
    const { config, ...rest } = dto;
    const project = await this.projectModel.findOneAndUpdate(
      { _id: id, owner: ownerId },
      { $set: { ...rest, ...(config ? { buildConfig: config } : {}) } },
      { new: true },
    );
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    return { project: await this.view(project) };
  }

  /** New secret; deliveries signed with the old one are rejected from now on */
  async rotateSecret(id: string, ownerId: string) {
    const project = await this.get(id, ownerId);
    const secret = this.newSecret();
    await this.projectModel.updateOne(
      { _id: project._id },
      { $set: { webhookSecret: this.secretBox.encrypt(secret, webhookContext(project.id)) } },
    );
    return { webhook: this.webhookSetup(project, secret) };
  }

  /**
   * Environment variables. Values are encrypted at rest; secret ones are
   * write-only (listed by name, never returned).
   */
  async listEnv(id: string, ownerId: string) {
    const project = await this.projectModel.findOne({ _id: id, owner: ownerId }).select('+envVars');
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    return {
      env: project.envVars.map((v) => ({
        key: v.key,
        secret: v.secret,
        value: v.secret ? null : this.secretBox.decrypt(v.value, envContext(project.id, v.key)),
        updatedAt: v.updatedAt,
      })),
    };
  }

  async setEnv(id: string, ownerId: string, key: string, dto: SetEnvVarDto) {
    if (!ENV_KEY.test(key)) {
      throw new BadRequestException(
        'Variable names use letters, digits and _, not starting with a digit',
      );
    }
    if (isReservedEnvKey(key)) {
      throw new BadRequestException(`${key} is set by DeployForge and cannot be overridden`);
    }
    const value = this.secretBox.encrypt(dto.value, envContext(id, key));
    const fields = { value, secret: dto.secret ?? true, updatedAt: new Date() };

    // Update in place if the key exists, otherwise append (max 100 variables)
    const updated = await this.projectModel.updateOne(
      { _id: id, owner: ownerId, 'envVars.key': key },
      {
        $set: {
          'envVars.$.value': fields.value,
          'envVars.$.secret': fields.secret,
          'envVars.$.updatedAt': fields.updatedAt,
        },
      },
    );
    if (updated.matchedCount === 0) {
      const added = await this.projectModel.updateOne(
        { _id: id, owner: ownerId, 'envVars.key': { $ne: key }, 'envVars.99': { $exists: false } },
        { $push: { envVars: { key, ...fields } } },
      );
      if (added.matchedCount === 0) {
        await this.get(id, ownerId); // 404 if not yours
        throw new BadRequestException('A project can have at most 100 variables');
      }
    }
    return this.listEnv(id, ownerId);
  }

  async deleteEnv(id: string, ownerId: string, key: string) {
    const result = await this.projectModel.updateOne(
      { _id: id, owner: ownerId },
      { $pull: { envVars: { key } } },
    );
    if (result.matchedCount === 0) {
      throw new NotFoundException('Project not found');
    }
    return this.listEnv(id, ownerId);
  }

  /** Version history, newest first */
  async listDeployments(id: string, ownerId: string) {
    await this.get(id, ownerId);
    const deployments = await this.history.listForProject(id, ownerId);
    // Which versions can still be restored: their artifact must still exist
    const builds = await this.buildModel
      .find({ _id: { $in: deployments.map((d) => d.build) } })
      .select('artifact.status artifact.imageId');
    const available = new Set(
      builds
        .filter((b) => b.artifact?.status === ArtifactStatus.AVAILABLE)
        .map((b) => b.artifact.imageId),
    );
    return {
      deployments: deployments.map((d) => ({ ...d, imageAvailable: available.has(d.imageId) })),
    };
  }

  /**
   * Roll back to an earlier version by deploying its EXISTING image again —
   * the same claim + queue + health check as any deploy, never a rebuild.
   * It becomes a new version ("rollback of vN"); the current one is marked rolled-back.
   */
  async rollback(id: string, ownerId: string, deploymentId: string) {
    await this.get(id, ownerId);
    const target = await this.history.findForProject(deploymentId, id, ownerId);
    if (!target) {
      throw new NotFoundException('Deployment not found in this project');
    }
    if (target.status === DeploymentRecordStatus.RUNNING) {
      throw new ConflictException(`v${target.version} is already the live version`);
    }
    if (target.health?.status !== 'healthy') {
      throw new BadRequestException(
        `v${target.version} never passed its health check (${target.status}); only versions that ran successfully can be restored`,
      );
    }
    const build = await this.buildModel.findOne({ _id: target.build, owner: ownerId });
    if (
      !build ||
      build.artifact?.status !== ArtifactStatus.AVAILABLE ||
      build.artifact.imageId !== target.imageId // same immutable image, or nothing
    ) {
      throw new ConflictException(
        `The image of v${target.version} is no longer kept (only the newest artifacts per repository are). ` +
          'A rollback never rebuilds: start a new build of that commit instead.',
      );
    }
    return this.deployments.create({ buildId: build.id }, ownerId, {
      kind: 'rollback',
      trigger: 'rollback',
      rollbackOf: target,
    });
  }

  /** Build the tip of the project's branch now (same pipeline as a push) */
  async build(id: string, ownerId: string) {
    const project = await this.get(id, ownerId);
    return this.buildsService.createBuild({
      ownerId,
      projectId: project.id,
      repoUrl: project.repoUrl,
      branch: project.branch,
      config: project.buildConfig,
      trigger: { source: 'manual' },
    });
  }

  private async get(id: string, ownerId: string) {
    const project = await this.projectModel.findOne({ _id: id, owner: ownerId });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    return project;
  }

  private newSecret() {
    return randomBytes(32).toString('hex'); // 256-bit HMAC key
  }

  private webhookUrl(project: Project) {
    const base = (this.config.get<string>('PUBLIC_URL') || 'http://localhost:5017').replace(
      /\/+$/,
      '',
    );
    return `${base}/api/webhooks/github/${project.id}`;
  }

  /** Exactly what to paste into GitHub → Settings → Webhooks → Add webhook */
  private webhookSetup(project: Project, secret: string) {
    return {
      url: this.webhookUrl(project),
      secret,
      contentType: 'application/json',
      events: ['push'],
    };
  }

  /** Public shape: never includes the webhook secret */
  private async view(project: Project) {
    const [latestBuild, liveDeployment] = await Promise.all([
      this.buildModel
        .findOne({ project: project._id })
        .sort({ createdAt: -1 })
        .select('status trigger commitSha createdAt'),
      this.buildModel
        .findOne({ project: project._id, 'deployInfo.state': DeploymentState.RUNNING })
        .sort({ 'deployInfo.requestedAt': -1 })
        .select('commitSha deployInfo.url deployInfo.imageRef deployInfo.deployedAt'),
    ]);
    return {
      id: project.id,
      name: project.name,
      repoUrl: project.repoUrl,
      branch: project.branch,
      autoDeploy: project.autoDeploy,
      buildConfig: project.buildConfig,
      healthCheckPath: project.healthCheckPath ?? null,
      startupTimeoutSeconds: project.startupTimeoutSeconds ?? 60,
      webhookUrl: this.webhookUrl(project),
      createdAt: project.createdAt,
      latestBuild,
      liveDeployment,
    };
  }
}

/** Encryption contexts: a ciphertext only decrypts for the project + field it was made for */
export const envContext = (projectId: string, key: string) => `${projectId}:env:${key}`;
export const webhookContext = (projectId: string) => `${projectId}:webhook`;
