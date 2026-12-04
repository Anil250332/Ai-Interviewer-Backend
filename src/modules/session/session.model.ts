import mongoose, { Schema, type Model, type Types } from 'mongoose';

export interface ISessionDocument {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  sessionId: string;
  tokenFamilyId: string;
  refreshTokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedBy: string | null;
  revokedReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const sessionSchema = new Schema<ISessionDocument>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    sessionId: {
      type: String,
      required: true,
    },
    tokenFamilyId: {
      type: String,
      required: true,
    },
    refreshTokenHash: {
      type: String,
      required: true,
      select: false,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    replacedBy: {
      type: String,
      default: null,
    },
    revokedReason: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
    strict: true,
    strictQuery: true,
    versionKey: false,
  },
);

sessionSchema.index({ sessionId: 1 }, { unique: true, name: 'idx_sessions_session_id_unique' });
sessionSchema.index(
  { refreshTokenHash: 1 },
  { unique: true, name: 'idx_sessions_refresh_hash_unique' },
);
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'idx_sessions_ttl' });
sessionSchema.index(
  { userId: 1, revokedAt: 1, expiresAt: 1, createdAt: -1, _id: -1 },
  { name: 'idx_sessions_user_active_created' },
);
sessionSchema.index(
  { tokenFamilyId: 1, revokedAt: 1, expiresAt: 1 },
  { name: 'idx_sessions_family_active' },
);

export const SessionModel: Model<ISessionDocument> =
  (mongoose.models.Session as Model<ISessionDocument> | undefined) ??
  mongoose.model<ISessionDocument>('Session', sessionSchema);
