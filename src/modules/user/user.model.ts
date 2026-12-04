import mongoose, { Schema, type Model, type Types } from 'mongoose';
import { USER_CONSTRAINTS, USER_ROLES, type UserRole } from '../../config/constants.js';

export interface IUserDocument {
  _id: Types.ObjectId;
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUserDocument>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: USER_CONSTRAINTS.NAME_MIN_LENGTH,
      maxlength: USER_CONSTRAINTS.NAME_MAX_LENGTH,
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: USER_CONSTRAINTS.EMAIL_MAX_LENGTH,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: USER_ROLES,
      default: 'user',
      required: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      required: true,
    },
  },
  {
    timestamps: true,
    strict: true,
    strictQuery: true,
    versionKey: false,
  },
);

userSchema.index({ email: 1 }, { unique: true, name: 'idx_users_email_unique' });

export const UserModel: Model<IUserDocument> =
  (mongoose.models.User as Model<IUserDocument> | undefined) ??
  mongoose.model<IUserDocument>('User', userSchema);
