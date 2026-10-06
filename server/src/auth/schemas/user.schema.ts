import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

@Schema({ timestamps: true })
export class User extends Document {
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email: string;

  @Prop({ type: String, default: null, trim: true })
  name: string | null;

  /** scrypt hash (see auth/password.ts); never returned by the API */
  @Prop({ required: true, select: false })
  passwordHash: string;

  createdAt: Date;
}

export const UserSchema = SchemaFactory.createForClass(User);
