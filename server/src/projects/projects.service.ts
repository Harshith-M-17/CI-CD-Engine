import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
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
