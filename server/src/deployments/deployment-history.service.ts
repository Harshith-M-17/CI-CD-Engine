import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Build } from '../builds/schemas/build.schema';
import { Project } from '../projects/schemas/project.schema';
import { DeploymentState } from '../common/enums/deployment-state.enum';
import {
  Deployment,
  DeploymentRecordStatus,
  FINAL_RECORD_STATUSES,
} from './schemas/deployment.schema';

/** Live container state → history status (transitional states change nothing) */
const STATUS_FOR_STATE: Partial<Record<DeploymentState, DeploymentRecordStatus>> = {
  [DeploymentState.RUNNING]: DeploymentRecordStatus.RUNNING,
  [DeploymentState.STOPPED]: DeploymentRecordStatus.STOPPED,
  [DeploymentState.FAILED]: DeploymentRecordStatus.FAILED,
  [DeploymentState.DELETED]: DeploymentRecordStatus.DELETED,
};

export interface NewDeploymentRecord {
  id: Types.ObjectId;
  build: Build;
  kind: 'deploy' | 'rollback';
  trigger: 'manual' | 'auto' | 'rollback';
  rollbackOf?: Deployment | null;
}

/**
 * Keeps the version history (deployments collection) in step with the live
 * state on each build. Used by the API (records are created when a deploy is
 * claimed) and by the worker (outcomes, replacements, lifecycle changes).
 */
@Injectable()
export class DeploymentHistoryService {
  private readonly logger = new Logger(DeploymentHistoryService.name);

  constructor(
    @InjectModel(Deployment.name) private readonly deploymentModel: Model<Deployment>,
    @InjectModel(Project.name) private readonly projectModel: Model<Project>,
  ) {}

  /** A deploy was claimed: add version N (atomic per-project counter, no duplicates) */
  async create(record: NewDeploymentRecord): Promise<Deployment> {
    const { build } = record;
    let version: number | null = null;
    if (build.project) {
      const project = await this.projectModel.findOneAndUpdate(
        { _id: build.project },
        { $inc: { deploymentSeq: 1 } },
        { new: true, projection: { deploymentSeq: 1 } },
      );
      version = project?.deploymentSeq ?? null;
    }
    return this.deploymentModel.create({
      _id: record.id,
      owner: build.owner,
      project: build.project ?? null,
      build: build._id,
      version,
      kind: record.kind,
      trigger: record.trigger,
      rollbackOf: record.rollbackOf?._id ?? null,
      rollbackOfVersion: record.rollbackOf?.version ?? null,
      imageRef: build.artifact.imageRef,
      imageId: build.artifact.imageId,
      commitSha: build.commitSha ?? null,
      requestedAt: build.deployInfo?.requestedAt ?? new Date(),
    });
  }

  /**
   * Mirror the build's live state onto its current version (outcome of a deploy,
   * stop/start/restart, drift). Final statuses are never overwritten.
   */
  async syncFromBuild(build: Build): Promise<void> {
    const info = build.deployInfo;
    const status = STATUS_FOR_STATE[info?.state];
    if (!info?.deploymentId || !status) {
      return;
    }
    const finished =
      status === DeploymentRecordStatus.RUNNING || status === DeploymentRecordStatus.FAILED;
    const record = await this.deploymentModel
      .findById(info.deploymentId)
      .select('requestedAt finishedAt');
    await this.deploymentModel.updateOne(
      { _id: info.deploymentId, status: { $nin: FINAL_RECORD_STATUSES } },
      {
        $set: {
          status,
          error: info.error ?? null,
          health: info.health ?? null,
          containerId: info.containerId ?? null,
          url: info.url ?? null,
          ...(finished && record && !record.finishedAt
            ? { finishedAt: new Date(), durationMs: Date.now() - record.requestedAt.getTime() }
            : {}),
        },
      },
    );
  }

  /** The live version of `build` was replaced by `by` (a newer deploy or a rollback) */
  async markReplaced(build: Build, by: Types.ObjectId | string, byRollback: boolean) {
    if (!build.deployInfo?.deploymentId) {
      return;
    }
    await this.deploymentModel.updateOne(
      { _id: build.deployInfo.deploymentId, status: { $nin: FINAL_RECORD_STATUSES } },
      {
        $set: {
          status: byRollback
            ? DeploymentRecordStatus.ROLLED_BACK
            : DeploymentRecordStatus.SUPERSEDED,
          replacedBy: by,
        },
      },
    );
  }

  /** Earlier versions of the same build lost their container when it was replaced */
  async replaceOtherVersionsOfBuild(build: Build, by: Types.ObjectId | null) {
    if (!by) return;
    const byRollback = (await this.kindOf(by)) === 'rollback';
    await this.deploymentModel.updateMany(
      {
        build: build._id,
        _id: { $ne: by },
        status: { $nin: [...FINAL_RECORD_STATUSES, DeploymentRecordStatus.FAILED] },
      },
      {
        $set: {
          status: byRollback
            ? DeploymentRecordStatus.ROLLED_BACK
            : DeploymentRecordStatus.SUPERSEDED,
          replacedBy: by,
        },
      },
    );
  }

  async markFailed(deploymentId: Types.ObjectId | string, error: string) {
    await this.deploymentModel.updateOne(
      { _id: deploymentId, status: DeploymentRecordStatus.PENDING },
      { $set: { status: DeploymentRecordStatus.FAILED, error, finishedAt: new Date() } },
    );
  }

  async kindOf(deploymentId: Types.ObjectId | string | null | undefined) {
    if (!deploymentId) return null;
    return (await this.deploymentModel.findById(deploymentId).select('kind'))?.kind ?? null;
  }

  listForProject(projectId: string, ownerId: string) {
    return this.deploymentModel
      .find({ project: projectId, owner: ownerId })
      .sort({ version: -1 })
      .limit(100)
      .lean();
  }

  findForProject(deploymentId: string, projectId: string, ownerId: string) {
    return this.deploymentModel.findOne({ _id: deploymentId, project: projectId, owner: ownerId });
  }
}
