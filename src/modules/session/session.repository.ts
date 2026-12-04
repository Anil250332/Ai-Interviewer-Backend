import { Types } from 'mongoose';
import type { PaginatedResult } from '../../core/types/common.types.js';
import {
  buildCursorPageMeta,
  decodeCursor,
  normalizePageLimit,
} from '../../utils/pagination.js';
import { SessionModel, type ISessionDocument } from './session.model.js';
import type {
  ClaimRotationInput,
  CreateSessionInput,
  PublicSessionDto,
  SessionEntity,
} from './session.types.js';

type LeanSession = Pick<
  ISessionDocument,
  | '_id'
  | 'userId'
  | 'sessionId'
  | 'tokenFamilyId'
  | 'expiresAt'
  | 'revokedAt'
  | 'replacedBy'
  | 'revokedReason'
  | 'createdAt'
  | 'updatedAt'
>;

function toSessionEntity(doc: LeanSession): SessionEntity {
  return {
    id: doc._id.toString(),
    userId: doc.userId.toString(),
    sessionId: doc.sessionId,
    tokenFamilyId: doc.tokenFamilyId,
    expiresAt: doc.expiresAt,
    revokedAt: doc.revokedAt,
    replacedBy: doc.replacedBy,
    revokedReason: doc.revokedReason,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export class SessionRepository {
  async createSession(input: CreateSessionInput): Promise<SessionEntity> {
    if (!Types.ObjectId.isValid(input.userId)) {
      throw new Error('Invalid userId for session creation');
    }

    const created = await SessionModel.create({
      userId: new Types.ObjectId(input.userId),
      sessionId: input.sessionId,
      tokenFamilyId: input.tokenFamilyId,
      refreshTokenHash: input.refreshTokenHash,
      expiresAt: input.expiresAt,
      revokedAt: null,
      replacedBy: null,
      revokedReason: null,
    });

    return toSessionEntity({
      _id: created._id,
      userId: created.userId,
      sessionId: created.sessionId,
      tokenFamilyId: created.tokenFamilyId,
      expiresAt: created.expiresAt,
      revokedAt: created.revokedAt,
      replacedBy: created.replacedBy,
      revokedReason: created.revokedReason,
      createdAt: created.createdAt,
      updatedAt: created.updatedAt,
    });
  }

  async findBySessionIdAndUser(sessionId: string, userId: string): Promise<SessionEntity | null> {
    if (!Types.ObjectId.isValid(userId)) {
      return null;
    }

    const doc = await SessionModel.findOne({
      sessionId,
      userId: new Types.ObjectId(userId),
    })
      .select(
        '_id userId sessionId tokenFamilyId expiresAt revokedAt replacedBy revokedReason createdAt updatedAt',
      )
      .lean<LeanSession | null>();

    return doc ? toSessionEntity(doc) : null;
  }

  async claimForRotation(input: ClaimRotationInput): Promise<SessionEntity | null> {
    if (!Types.ObjectId.isValid(input.userId)) {
      return null;
    }

    const now = new Date();
    const updated = await SessionModel.findOneAndUpdate(
      {
        sessionId: input.sessionId,
        userId: new Types.ObjectId(input.userId),
        tokenFamilyId: input.tokenFamilyId,
        refreshTokenHash: input.refreshTokenHash,
        revokedAt: null,
        replacedBy: null,
        expiresAt: { $gt: now },
      },
      {
        $set: {
          revokedAt: now,
          replacedBy: input.replacedBySessionId,
          revokedReason: 'rotated',
        },
      },
      {
        new: true,
        projection:
          '_id userId sessionId tokenFamilyId expiresAt revokedAt replacedBy revokedReason createdAt updatedAt',
      },
    ).lean<LeanSession | null>();

    return updated ? toSessionEntity(updated) : null;
  }

  async markReuseAndRevokeFamily(tokenFamilyId: string, reusedSessionId: string): Promise<void> {
    const now = new Date();
    await SessionModel.updateOne(
      { sessionId: reusedSessionId },
      { $set: { revokedReason: 'token_reuse' } },
    );

    await SessionModel.updateMany(
      { tokenFamilyId, revokedAt: null },
      { $set: { revokedAt: now, revokedReason: 'token_reuse' } },
    );
  }

  async isFamilyReuseDetected(tokenFamilyId: string): Promise<boolean> {
    const found = await SessionModel.exists({
      tokenFamilyId,
      revokedReason: 'token_reuse',
    });
    return found !== null;
  }

  async revokeSessionById(sessionId: string, reason = 'logout'): Promise<boolean> {
    const now = new Date();
    const res = await SessionModel.updateOne(
      { sessionId, revokedAt: null },
      { $set: { revokedAt: now, revokedReason: reason } },
    );
    return res.modifiedCount > 0;
  }

  async revokeFamily(tokenFamilyId: string, reason = 'logout'): Promise<number> {
    const now = new Date();
    const res = await SessionModel.updateMany(
      { tokenFamilyId, revokedAt: null },
      { $set: { revokedAt: now, revokedReason: reason } },
    );
    return res.modifiedCount;
  }

  async revokeAllForUser(userId: string): Promise<{ revokedCount: number; familyIds: string[] }> {
    if (!Types.ObjectId.isValid(userId)) {
      return { revokedCount: 0, familyIds: [] };
    }

    const userObjectId = new Types.ObjectId(userId);
    const now = new Date();

    const activeFamilies = await SessionModel.distinct('tokenFamilyId', {
      userId: userObjectId,
      revokedAt: null,
      expiresAt: { $gt: now },
    });

    const res = await SessionModel.updateMany(
      { userId: userObjectId, revokedAt: null },
      { $set: { revokedAt: now, revokedReason: 'logout_all' } },
    );

    return {
      revokedCount: res.modifiedCount,
      familyIds: activeFamilies.filter((id): id is string => typeof id === 'string'),
    };
  }

  async hasActiveFamily(userId: string, tokenFamilyId: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(userId)) {
      return false;
    }

    const now = new Date();
    const found = await SessionModel.exists({
      userId: new Types.ObjectId(userId),
      tokenFamilyId,
      revokedAt: null,
      expiresAt: { $gt: now },
    });

    return found !== null;
  }

  async listActiveSessionsForUser(
    userId: string,
    currentFamilyId: string,
    options?: { limit?: number; cursor?: string },
  ): Promise<PaginatedResult<PublicSessionDto>> {
    if (!Types.ObjectId.isValid(userId)) {
      return {
        items: [],
        meta: {
          limit: normalizePageLimit(options?.limit),
          hasNextPage: false,
          nextCursor: null,
        },
      };
    }

    const limit = normalizePageLimit(options?.limit);
    const now = new Date();
    const filter: Record<string, unknown> = {
      userId: new Types.ObjectId(userId),
      revokedAt: null,
      expiresAt: { $gt: now },
    };

    if (options?.cursor) {
      const decoded = decodeCursor(options.cursor);
      if (Types.ObjectId.isValid(decoded.id)) {
        filter.$or = [
          { createdAt: { $lt: decoded.createdAt } },
          { createdAt: decoded.createdAt, _id: { $lt: new Types.ObjectId(decoded.id) } },
        ];
      }
    }

    const docs = await SessionModel.find(filter)
      .select('_id sessionId tokenFamilyId expiresAt createdAt updatedAt')
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean<
        Array<
          Pick<
            ISessionDocument,
            '_id' | 'sessionId' | 'tokenFamilyId' | 'expiresAt' | 'createdAt' | 'updatedAt'
          >
        >
      >();

    const { items, meta } = buildCursorPageMeta(docs, limit, (item) => ({
      createdAt: item.createdAt,
      id: item._id.toString(),
    }));

    return {
      items: items.map((doc) => ({
        sessionId: doc.sessionId,
        expiresAt: doc.expiresAt.toISOString(),
        createdAt: doc.createdAt.toISOString(),
        updatedAt: doc.updatedAt.toISOString(),
        isCurrent: doc.tokenFamilyId === currentFamilyId,
      })),
      meta,
    };
  }
}
