import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';
import { BuildConfigDto } from '../../builds/dto/build-config.dto';

/**
 * A GitHub repository + branch that DeployForge builds and deploys, by hand or
 * automatically on every push (webhook).
 */
/** One environment variable; the value is AES-256-GCM encrypted (see SecretBoxService) */
@Schema({ _id: false })
export class EnvVar {
  @Prop({ required: true })
  key: string;

  @Prop({ required: true })
  value: string;

  /** Secret values are write-only: the API never returns them */
  @Prop({ default: true })
  secret: boolean;

  @Prop({ type: Date, default: () => new Date() })
  updatedAt: Date;
}

export const EnvVarSchema = SchemaFactory.createForClass(EnvVar);

@Schema({ timestamps: true })
export class Project extends Document {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true, index: true })
  owner: Types.ObjectId;

  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ required: true, trim: true })
  repoUrl: string;

  /** Only pushes to this branch trigger builds */
  @Prop({ required: true, default: 'main' })
  branch: string;

  /** Deploy automatically when a build of this project succeeds */
  @Prop({ default: true })
  autoDeploy: boolean;

  /** Build settings applied to every build of this project (unset = auto-detect) */
  @Prop({ type: Object, default: {} })
  buildConfig: BuildConfigDto;

  /** Health check endpoint (e.g. /health); null = "/" and any answer below 500 */
  @Prop({ type: String, default: null })
  healthCheckPath: string | null;

  /** How long a new container has to become healthy */
  @Prop({ type: Number, default: 60 })
  startupTimeoutSeconds: number;

  /** Last deployment version number handed out (incremented atomically) */
  @Prop({ type: Number, default: 0 })
  deploymentSeq: number;

  /** Encrypted; not loaded unless explicitly selected (`+envVars`) */
  @Prop({ type: [EnvVarSchema], default: [], select: false })
  envVars: EnvVar[];

  /** HMAC key shared with GitHub; shown once, never returned by normal reads (encrypted) */
  @Prop({ required: true, select: false })
  webhookSecret: string;

  createdAt: Date;
}

export const ProjectSchema = SchemaFactory.createForClass(Project);
