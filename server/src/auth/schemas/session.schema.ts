import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';

/**
 * One refresh token = one session. Only the SHA-256 of the token is stored, so a
 * database leak does not hand out usable tokens.
 */
@Schema({ timestamps: true })
export class Session extends Document {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true, index: true })
  user: Types.ObjectId;

  @Prop({ required: true, unique: true })
  tokenHash: string;

  /** TTL index: MongoDB deletes the document automatically once this time passes */
  @Prop({ type: Date, required: true, index: { expireAfterSeconds: 0 } })
  expiresAt: Date;

  @Prop({ type: Date, default: null })
  revokedAt: Date | null;

  /** rotated: replaced by a newer token (reuse = theft); logout: ended by the user */
  @Prop({ type: String, enum: ['rotated', 'logout', 'reuse-detected', null], default: null })
  revokedReason: 'rotated' | 'logout' | 'reuse-detected' | null;
}

export const SessionSchema = SchemaFactory.createForClass(Session);
