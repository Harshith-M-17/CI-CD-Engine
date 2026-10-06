import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { Project } from './schemas/project.schema';
import { CreateProjectDto, UpdateProjectDto } from './dto/project.dto';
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
  ) {}

  /** Returns the webhook secret this once; later reads never include it */
  async create(dto: CreateProjectDto, ownerId: string) {
    const secret = this.newSecret();
    const project = await this.projectModel.create({
      owner: ownerId,
      name: dto.name,
      repoUrl: dto.repoUrl,
      branch: dto.branch ?? 'main',
      autoDeploy: dto.autoDeploy ?? true,
      buildConfig: dto.config ?? {},
      webhookSecret: secret,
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
    await this.projectModel.updateOne({ _id: project._id }, { $set: { webhookSecret: secret } });
    return { webhook: this.webhookSetup(project, secret) };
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
      webhookUrl: this.webhookUrl(project),
      createdAt: project.createdAt,
      latestBuild,
      liveDeployment,
    };
  }
}
