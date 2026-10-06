import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Document } from 'mongoose';
import { BuildStatus } from '../../common/enums/build-status.enum';
import { BuildStepStatus } from '../../common/enums/build-step-status.enum';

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

@Schema({ _id: false })
export class DeployInfo {
  @ApiPropertyOptional({ description: 'Deployment URL' })
  @Prop({ type: String, default: null })
  url: string | null;

  @ApiPropertyOptional({ description: 'Docker container ID' })
  @Prop({ type: String, default: null })
  containerId: string | null;

  @ApiPropertyOptional({ description: 'Host port for the deployment' })
  @Prop({ type: String, default: null })
  hostPort: string | null;

  @ApiPropertyOptional({ description: 'Port mappings string' })
  @Prop({ type: String, default: null })
  portMappings: string | null;

  @ApiPropertyOptional({ description: 'Deployment timestamp' })
  @Prop({ type: Date, default: null })
  deployedAt: Date | null;
}

export const DeployInfoSchema = SchemaFactory.createForClass(DeployInfo);

@Schema({ timestamps: true })
export class Build extends Document {
  @ApiProperty({ description: 'GitHub repository URL' })
  @Prop({ required: true, trim: true })
  repoUrl: string;

  @ApiProperty({ enum: BuildStatus, default: BuildStatus.IN_PROGRESS })
  @Prop({
    type: String,
    enum: BuildStatus,
    default: BuildStatus.IN_PROGRESS,
  })
  status: BuildStatus;

  @ApiProperty({ description: 'Aggregated build logs' })
  @Prop({ type: String, default: '' })
  logs: string;

  @ApiProperty({ type: BuildSteps })
  @Prop({ type: BuildStepsSchema, default: () => ({}) })
  steps: BuildSteps;

  @ApiProperty({ type: DeployInfo })
  @Prop({ type: DeployInfoSchema, default: () => ({}) })
  deployInfo: DeployInfo;

  @ApiProperty({ description: 'Creation timestamp' })
  createdAt: Date;

  @ApiProperty({ description: 'Last update timestamp' })
  updatedAt: Date;
}

export const BuildSchema = SchemaFactory.createForClass(Build);

BuildSchema.pre('save', function (next) {
  this.updatedAt = new Date();
  next();
});
