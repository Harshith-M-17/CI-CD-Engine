import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema, Types } from 'mongoose';
import { HealthInfo, HealthInfoSchema } from '../../builds/schemas/build.schema';

/**
 * Status of one deployment version:
 *   pending → running | failed
 *   running → superseded (a newer deploy replaced it) | rolled-back (a rollback replaced it)
 *           | stopped | deleted
 * superseded / rolled-back / deleted are final: later events never overwrite them.
 */
export enum DeploymentRecordStatus {
  PENDING = 'pending',
  RUNNING = 'running',
  FAILED = 'failed',
  STOPPED = 'stopped',
  SUPERSEDED = 'superseded',
  ROLLED_BACK = 'rolled-back',
  DELETED = 'deleted',
}

export const FINAL_RECORD_STATUSES = [
  DeploymentRecordStatus.SUPERSEDED,
  DeploymentRecordStatus.ROLLED_BACK,
  DeploymentRecordStatus.DELETED,
];

/**
 * Append-only history: one document per deploy request (a version). The build's
 * `deployInfo` is the live state of its container; this is what was deployed when.
 */
@Schema({ timestamps: true })
export class Deployment extends Document {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true, index: true })
  owner: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Project', default: null, index: true })
  project: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Build', required: true, index: true })
  build: Types.ObjectId;

  /** v1, v2, … per project (null for one-off builds without a project) */
  @Prop({ type: Number, default: null })
  version: number | null;

  @Prop({ type: String, enum: ['deploy', 'rollback'], default: 'deploy' })
  kind: 'deploy' | 'rollback';

  /** For a rollback: the earlier version whose image is redeployed */
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Deployment', default: null })
  rollbackOf: Types.ObjectId | null;

  @Prop({ type: Number, default: null })
  rollbackOfVersion: number | null;

  /** manual (a person), auto (a successful project build), rollback */
  @Prop({ type: String, enum: ['manual', 'auto', 'rollback'], default: 'manual' })
  trigger: 'manual' | 'auto' | 'rollback';

  // The immutable artifact this version runs
  @Prop({ type: String, required: true })
  imageRef: string;

  @Prop({ type: String, required: true })
  imageId: string;

  @Prop({ type: String, default: null })
  commitSha: string | null;

  @Prop({
    type: String,
    enum: Object.values(DeploymentRecordStatus),
    default: DeploymentRecordStatus.PENDING,
  })
  status: DeploymentRecordStatus;

  @Prop({ type: String, default: null })
  error: string | null;

  @Prop({ type: HealthInfoSchema, default: null })
  health: HealthInfo | null;

  @Prop({ type: String, default: null })
  containerId: string | null;

  @Prop({ type: String, default: null })
  url: string | null;

  /** The deployment that replaced this one */
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Deployment', default: null })
  replacedBy: Types.ObjectId | null;

  @Prop({ type: Date, required: true })
  requestedAt: Date;

  @Prop({ type: Date, default: null })
  finishedAt: Date | null;

  @Prop({ type: Number, default: null })
  durationMs: number | null;

  createdAt: Date;
}

export const DeploymentSchema = SchemaFactory.createForClass(Deployment);
DeploymentSchema.index({ project: 1, version: -1 });
