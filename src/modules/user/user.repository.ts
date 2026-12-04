import { Types } from 'mongoose';
import { UserModel, type IUserDocument } from './user.model.js';
import type {
  CreateUserInput,
  PublicUserDto,
  UpdateUserProfileInput,
  UserEntity,
} from './user.types.js';

type LeanUserPublic = Pick<
  IUserDocument,
  '_id' | 'name' | 'email' | 'role' | 'isActive' | 'createdAt' | 'updatedAt'
>;

type LeanUserAuth = LeanUserPublic & Pick<IUserDocument, 'passwordHash'>;

function toPublicUserDto(doc: LeanUserPublic): PublicUserDto {
  return {
    id: doc._id.toString(),
    name: doc.name,
    email: doc.email,
    role: doc.role,
    isActive: doc.isActive,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

function toUserEntity(doc: LeanUserAuth): UserEntity {
  return {
    id: doc._id.toString(),
    name: doc.name,
    email: doc.email,
    passwordHash: doc.passwordHash,
    role: doc.role,
    isActive: doc.isActive,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export class UserRepository {
  async findActivePublicById(userId: string): Promise<PublicUserDto | null> {
    if (!Types.ObjectId.isValid(userId)) {
      return null;
    }

    const doc = await UserModel.findOne({
      _id: new Types.ObjectId(userId),
      isActive: true,
    })
      .select('_id name email role isActive createdAt updatedAt')
      .lean<LeanUserPublic | null>();

    return doc ? toPublicUserDto(doc) : null;
  }

  async findAuthByEmail(normalizedEmail: string): Promise<UserEntity | null> {
    const doc = await UserModel.findOne({
      email: normalizedEmail,
    })
      .select('_id name email passwordHash role isActive createdAt updatedAt')
      .lean<LeanUserAuth | null>();

    return doc ? toUserEntity(doc) : null;
  }

  async existsByEmail(normalizedEmail: string): Promise<boolean> {
    const exists = await UserModel.exists({ email: normalizedEmail });
    return exists !== null;
  }

  async createUser(input: CreateUserInput): Promise<PublicUserDto> {
    const created = await UserModel.create({
      name: input.name,
      email: input.email,
      passwordHash: input.passwordHash,
      role: input.role ?? 'user',
      isActive: true,
    });

    return toPublicUserDto({
      _id: created._id,
      name: created.name,
      email: created.email,
      role: created.role,
      isActive: created.isActive,
      createdAt: created.createdAt,
      updatedAt: created.updatedAt,
    });
  }

  async deleteById(userId: string): Promise<void> {
    if (!Types.ObjectId.isValid(userId)) {
      return;
    }
    await UserModel.deleteOne({ _id: new Types.ObjectId(userId) });
  }

  async updateProfileById(
    userId: string,
    input: UpdateUserProfileInput,
  ): Promise<PublicUserDto | null> {
    if (!Types.ObjectId.isValid(userId)) {
      return null;
    }

    const updated = await UserModel.findOneAndUpdate(
      { _id: new Types.ObjectId(userId), isActive: true },
      { $set: { name: input.name } },
      {
        new: true,
        runValidators: true,
        projection: '_id name email role isActive createdAt updatedAt',
      },
    ).lean<LeanUserPublic | null>();

    return updated ? toPublicUserDto(updated) : null;
  }

  async updatePasswordHashById(userId: string, passwordHash: string): Promise<void> {
    if (!Types.ObjectId.isValid(userId)) {
      return;
    }
    await UserModel.updateOne(
      { _id: new Types.ObjectId(userId) },
      { $set: { passwordHash } },
    );
  }
}
