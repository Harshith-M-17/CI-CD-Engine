import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';
import { BuildStatus } from '../../common/enums/build-status.enum';
import { BuildStepStatus } from '../../common/enums/build-step-status.enum';
import { ArtifactStatus } from '../../common/enums/artifact-status.enum';
import { DeploymentState } from '../../common/enums/deployment-state.enum';

@Schema({ _id: false })
export class BuildStep {
  @ApiProperty({ enum: BuildStepStatus, default: BuildStepStatus.PENDING })
  @Prop({
    type: String,
    enum: BuildStepStatus,
    default: BuildStepStatus.PENDING,
  })
  status: BuildStepStatus;

  @ApiProperty({ description: 'Logs for this build step', default: '' })
  @Prop({ type: String, default: '' })
  logs: string;
}

export const BuildStepSchema = SchemaFactory.createForClass(BuildStep);

@Schema({ _id: false })
export class BuildSteps {
  @ApiProperty({ type: BuildStep })
  @Prop({ type: BuildStepSchema, default: () => ({}) })
  clone: BuildStep;

  @ApiProperty({ type: BuildStep })
  @Prop({ type: BuildStepSchema, default: () => ({}) })
  build: BuildStep;

  @ApiProperty({ type: BuildStep })
  @Prop({ type: BuildStepSchema, default: () => ({}) })
  test: BuildStep;

  @ApiProperty({ type: BuildStep })
  @Prop({ type: BuildStepSchema, default: () => ({}) })
  deploy: BuildStep;
}

export const BuildStepsSchema = SchemaFactory.createForClass(BuildSteps);

/** Result of the HTTP health check that decided whether a deployment is running */
@Schema({ _id: false })
export class HealthInfo {
  @ApiPropertyOptional({ enum: ['healthy', 'unhealthy'] })
  @Prop({ type: String, default: null })
  status: 'healthy' | 'unhealthy' | null;

  @ApiPropertyOptional({ example: '/health' })
  @Prop({ type: String, default: null })
  path: string | null;

  @ApiPropertyOptional()
  @Prop({ type: Number, default: null })
  httpStatus: number | null;

  @ApiPropertyOptional()
  @Prop({ type: Number, default: null })
  latencyMs: number | null;

  @ApiPropertyOptional()
  @Prop({ type: Number, default: null })
  attempts: number | null;

  @ApiPropertyOptional()
  @Prop({ type: String, default: null })
  error: string | null;

  @ApiPropertyOptional()
  @Prop({ type: Date, default: null })
  checkedAt: Date | null;
}

export const HealthInfoSchema = SchemaFactory.createForClass(HealthInfo);

@Schema({ _id: false })
export class DeployInfo {
  @ApiPropertyOptional({ description: 'Deployment URL' })
  @Prop({ type: String, default: null })
  url: string | null;

  @ApiPropertyOptional({ description: 'Docker container ID' })
  @Prop({ type: String, default: null })
  containerId: string | null;

  @ApiPropertyOptional({ description: 'Docker container name' })
  @Prop({ type: String, default: null })
  containerName: string | null;

  @ApiPropertyOptional({ description: 'Container state when last checked (running, exited, ...)' })
  @Prop({ type: String, default: null })
  status: string | null;

  @ApiPropertyOptional({ enum: DeploymentState, description: 'Deployment lifecycle state' })
  @Prop({ type: String, enum: [...Object.values(DeploymentState), null], default: null })
  state: DeploymentState | null;

  @ApiPropertyOptional({ description: 'Why the deployment is failed, if it is' })
  @Prop({ type: String, default: null })
  error: string | null;

  @ApiPropertyOptional({ description: 'Queue job carrying out the current/last action' })
  @Prop({ type: String, default: null })
  jobId: string | null;

  @ApiPropertyOptional({ type: HealthInfo })
  @Prop({ type: HealthInfoSchema, default: null })
  health: HealthInfo | null;

  @ApiPropertyOptional({ description: 'Names (never values) of the env vars the container got' })
  @Prop({ type: [String], default: undefined })
  envKeys?: string[];

  @ApiPropertyOptional({
    description: 'Version record (deployments collection) of the current deploy',
  })
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Deployment', default: null })
  deploymentId: Types.ObjectId | null;

  @ApiPropertyOptional({ description: 'When this deployment was requested (newest request wins)' })
  @Prop({ type: Date, default: null })
  requestedAt: Date | null;

  @ApiPropertyOptional({ description: 'When the state last changed' })
  @Prop({ type: Date, default: null })
  stateChangedAt: Date | null;

  @ApiPropertyOptional({ description: 'Port the app listens on inside the container' })
  @Prop({ type: Number, default: null })
  containerPort: number | null;

  @ApiPropertyOptional({ description: 'Host port for the deployment' })
  @Prop({ type: String, default: null })
  hostPort: string | null;

  @ApiPropertyOptional({ description: 'Port mappings string' })
  @Prop({ type: String, default: null })
  portMappings: string | null;

  @ApiPropertyOptional({ description: 'Deployment timestamp' })
  @Prop({ type: Date, default: null })
  deployedAt: Date | null;

  @ApiPropertyOptional({ description: 'Tag of the artifact image that is running' })
  @Prop({ type: String, default: null })
  imageRef: string | null;

  @ApiPropertyOptional({ description: 'Image ID (sha256) of the artifact that is running' })
  @Prop({ type: String, default: null })
  imageId: string | null;

  @ApiPropertyOptional({ description: 'Commit SHA of the code that is running' })
  @Prop({ type: String, default: null })
  commitSha: string | null;
}

export const DeployInfoSchema = SchemaFactory.createForClass(DeployInfo);

/** What started a build: a person (manual) or a GitHub push (webhook) */
@Schema({ _id: false })
export class BuildTrigger {
  @ApiProperty({ enum: ['manual', 'webhook'], default: 'manual' })
  @Prop({ type: String, enum: ['manual', 'webhook'], default: 'manual' })
  source: 'manual' | 'webhook';

  @ApiPropertyOptional({ description: 'X-GitHub-Delivery (unique: a redelivery is ignored)' })
  @Prop({ type: String, default: null })
  deliveryId: string | null;

  @ApiPropertyOptional({ description: 'Commit requested by the push (built exactly)' })
  @Prop({ type: String, default: null })
  commitSha: string | null;

  @ApiPropertyOptional({ example: 'refs/heads/main' })
  @Prop({ type: String, default: null })
  ref: string | null;

  @ApiPropertyOptional()
  @Prop({ type: String, default: null })
  pusher: string | null;

  @ApiPropertyOptional({ description: 'First line of the head commit message' })
  @Prop({ type: String, default: null })
  message: string | null;
}

export const BuildTriggerSchema = SchemaFactory.createForClass(BuildTrigger);

/**
 * Snapshot of the settings this build actually used, after auto-detection.
 * '' means the step was skipped; null means not applicable (repo Dockerfile).
 */
@Schema({ _id: false })
export class BuildConfig {
  @ApiPropertyOptional({ enum: ['node', 'dockerfile'] })
  @Prop({ type: String, default: null })
  runtime: 'node' | 'dockerfile' | null;

  @ApiPropertyOptional({ example: '24' })
  @Prop({ type: String, default: null })
  nodeVersion: string | null;

  @ApiPropertyOptional({ example: 'npm ci' })
  @Prop({ type: String, default: null })
  installCommand: string | null;

  @ApiPropertyOptional({ example: 'npm run build' })
  @Prop({ type: String, default: null })
  buildCommand: string | null;

  @ApiPropertyOptional({ example: 'npm test' })
  @Prop({ type: String, default: null })
  testCommand: string | null;

  @ApiPropertyOptional({ example: 'npm start' })
  @Prop({ type: String, default: null })
  startCommand: string | null;

  @ApiPropertyOptional({ example: 3000 })
  @Prop({ type: Number, default: null })
  containerPort: number | null;
}

export const BuildConfigSchema = SchemaFactory.createForClass(BuildConfig);

/**
 * The Docker image a successful build produced. Built once, tested by image ID,
 * and deployed by that same image ID (never rebuilt).
 */
@Schema({ _id: false })
export class Artifact {
  @ApiProperty({ enum: ArtifactStatus, default: ArtifactStatus.PENDING })
  @Prop({ type: String, enum: ArtifactStatus, default: ArtifactStatus.PENDING })
  status: ArtifactStatus;

  @ApiPropertyOptional({ example: 'deployforge/owner/repo' })
  @Prop({ type: String, default: null })
  imageName: string | null;

  @ApiPropertyOptional({ example: 'f3a9c1d-6ac48e22dda317540b5ba49e' })
  @Prop({ type: String, default: null })
  imageTag: string | null;

  @ApiPropertyOptional({ description: 'imageName:imageTag' })
  @Prop({ type: String, default: null })
  imageRef: string | null;

  @ApiPropertyOptional({ description: 'Content-addressed image ID (sha256:...)' })
  @Prop({ type: String, default: null })
  imageId: string | null;

  @ApiPropertyOptional({ description: 'Image size in bytes' })
  @Prop({ type: Number, default: null })
  sizeBytes: number | null;

  @ApiPropertyOptional({ description: 'When the artifact became available' })
  @Prop({ type: Date, default: null })
  createdAt: Date | null;
}

export const ArtifactSchema = SchemaFactory.createForClass(Artifact);

@Schema({ timestamps: true })
export class Build extends Document {
  /** Account that started the build; all build/deployment queries are scoped to it */
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', default: null, index: true })
  owner: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Project', default: null, index: true })
  project: Types.ObjectId | null;

  @ApiProperty({ type: BuildTrigger })
  @Prop({ type: BuildTriggerSchema, default: () => ({}) })
  trigger: BuildTrigger;

  @ApiProperty({ description: 'GitHub repository URL' })
  @Prop({ required: true, trim: true })
  repoUrl: string;

  @ApiProperty({ enum: BuildStatus, default: BuildStatus.QUEUED })
  @Prop({
    type: String,
    enum: BuildStatus,
    default: BuildStatus.QUEUED,
  })
  status: BuildStatus;

  @ApiPropertyOptional({ description: 'Commit SHA that was built (HEAD of the cloned branch)' })
  @Prop({ type: String, default: null })
  commitSha: string | null;

  @ApiPropertyOptional({ description: 'Branch that was cloned' })
  @Prop({ type: String, default: null })
  branch: string | null;

  @ApiProperty({ description: 'Aggregated build logs' })
  @Prop({ type: String, default: '' })
  logs: string;

  @ApiProperty({ type: BuildSteps })
  @Prop({ type: BuildStepsSchema, default: () => ({}) })
  steps: BuildSteps;

  @ApiProperty({ type: BuildConfig })
  @Prop({ type: BuildConfigSchema, default: () => ({}) })
  config: BuildConfig;

  @ApiProperty({ type: Artifact })
  @Prop({ type: ArtifactSchema, default: () => ({}) })
  artifact: Artifact;

  @ApiProperty({ type: DeployInfo })
  @Prop({ type: DeployInfoSchema, default: () => ({}) })
  deployInfo: DeployInfo;

  @ApiProperty({ description: 'Creation timestamp' })
  createdAt: Date;

  @ApiProperty({ description: 'Last update timestamp' })
  updatedAt: Date;
}

export const BuildSchema = SchemaFactory.createForClass(Build);

// Idempotent webhooks: GitHub redelivers with the same delivery ID, and this index
// makes a second insert fail atomically (even for two simultaneous deliveries)
BuildSchema.index(
  { 'trigger.deliveryId': 1 },
  { unique: true, partialFilterExpression: { 'trigger.deliveryId': { $type: 'string' } } },
);

// Supports the retention query: available artifacts of one image, newest first
BuildSchema.index({ 'artifact.imageName': 1, 'artifact.status': 1, createdAt: -1 });

BuildSchema.pre('save', function (next) {
  this.updatedAt = new Date();
  next();
});
