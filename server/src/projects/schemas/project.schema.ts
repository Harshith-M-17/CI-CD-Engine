import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';
import { BuildConfigDto } from '../../builds/dto/build-config.dto';

/**
 * A GitHub repository + branch that DeployForge builds and deploys, by hand or
 * automatically on every push (webhook).
 */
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

  /** HMAC key shared with GitHub; shown once, never returned by normal reads */
  @Prop({ required: true, select: false })
  webhookSecret: string;

  createdAt: Date;
}

export const ProjectSchema = SchemaFactory.createForClass(Project);
