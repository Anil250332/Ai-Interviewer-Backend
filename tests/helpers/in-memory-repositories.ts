import { Types } from 'mongoose';
import type { PaginatedResult } from '../../src/core/types/common.types.js';
import { SessionRepository } from '../../src/modules/session/session.repository.js';
import type {
  ClaimRotationInput,
  CreateSessionInput,
  PublicSessionDto,
  SessionEntity,
} from '../../src/modules/session/session.types.js';
import { UserRepository } from '../../src/modules/user/user.repository.js';
import type {
  CreateUserInput,
  PublicUserDto,
  UpdateUserProfileInput,
  UserEntity,
} from '../../src/modules/user/user.types.js';
import {
  buildCursorPageMeta,
  decodeCursor,
  normalizePageLimit,
} from '../../src/utils/pagination.js';

export class InMemoryUserRepository extends UserRepository {
  private readonly users = new Map<string, UserEntity>();

  clear(): void {
    this.users.clear();
  }

  override async findActivePublicById(userId: string): Promise<PublicUserDto | null> {
    const user = this.users.get(userId);
    if (!user || !user.isActive) {
      return null;
    }
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      isActive: user.isActive,
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
    };
  }

  override async findAuthByEmail(normalizedEmail: string): Promise<UserEntity | null> {
    for (const user of this.users.values()) {
      if (user.email === normalizedEmail) {
        return { ...user };
      }
    }
    return null;
  }

  override async existsByEmail(normalizedEmail: string): Promise<boolean> {
    for (const user of this.users.values()) {
      if (user.email === normalizedEmail) {
        return true;
      }
    }
    return false;
  }

  override async createUser(input: CreateUserInput): Promise<PublicUserDto> {
    for (const existing of this.users.values()) {
      if (existing.email === input.email) {
        const dup = Object.assign(new Error('E11000 duplicate key'), {
          code: 11000,
          keyPattern: { email: 1 },
        });
        throw dup;
      }
    }

    const now = new Date();
    const id = new Types.ObjectId().toString();
    const record: UserEntity = {
      id,
      name: input.name,
      email: input.email,
      passwordHash: input.passwordHash,
      role: input.role ?? 'user',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(id, record);

    return {
      id: record.id,
      name: record.name,
      email: record.email,
      role: record.role,
      isActive: record.isActive,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  override async deleteById(userId: string): Promise<void> {
    this.users.delete(userId);
  }

  override async updateProfileById(
    userId: string,
    input: UpdateUserProfileInput,
  ): Promise<PublicUserDto | null> {
    const existing = this.users.get(userId);
    if (!existing || !existing.isActive) {
      return null;
    }
    const updated: UserEntity = {
      ...existing,
      name: input.name,
      updatedAt: new Date(),
    };
    this.users.set(userId, updated);
    return {
      id: updated.id,
      name: updated.name,
      email: updated.email,
      role: updated.role,
      isActive: updated.isActive,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  override async updatePasswordHashById(userId: string, passwordHash: string): Promise<void> {
    const existing = this.users.get(userId);
    if (existing) {
      this.users.set(userId, { ...existing, passwordHash, updatedAt: new Date() });
    }
  }

  setUserActive(userId: string, isActive: boolean): void {
    const existing = this.users.get(userId);
    if (existing) {
      this.users.set(userId, { ...existing, isActive, updatedAt: new Date() });
    }
  }
}

interface StoredSession extends SessionEntity {
  refreshTokenHash: string;
}

export class InMemorySessionRepository extends SessionRepository {
  private readonly sessions = new Map<string, StoredSession>();

  clear(): void {
    this.sessions.clear();
  }

  override async createSession(input: CreateSessionInput): Promise<SessionEntity> {
    const now = new Date();
    const doc: StoredSession = {
      id: new Types.ObjectId().toString(),
      userId: input.userId,
      sessionId: input.sessionId,
      tokenFamilyId: input.tokenFamilyId,
      refreshTokenHash: input.refreshTokenHash,
      expiresAt: input.expiresAt,
      revokedAt: null,
      replacedBy: null,
      revokedReason: null,
      createdAt: now,
      updatedAt: now,
    };
    this.sessions.set(doc.sessionId, doc);
    const { refreshTokenHash: _hidden, ...entity } = doc;
    return entity;
  }

  override async findBySessionIdAndUser(
    sessionId: string,
    userId: string,
  ): Promise<SessionEntity | null> {
    const doc = this.sessions.get(sessionId);
    if (!doc || doc.userId !== userId) {
      return null;
    }
    const { refreshTokenHash: _hidden, ...entity } = doc;
    return entity;
  }

  override async claimForRotation(input: ClaimRotationInput): Promise<SessionEntity | null> {
    const doc = this.sessions.get(input.sessionId);
    const now = new Date();
    if (
      !doc ||
      doc.userId !== input.userId ||
      doc.tokenFamilyId !== input.tokenFamilyId ||
      doc.refreshTokenHash !== input.refreshTokenHash ||
      doc.revokedAt !== null ||
      doc.replacedBy !== null ||
      doc.expiresAt <= now
    ) {
      return null;
    }

    doc.revokedAt = now;
    doc.replacedBy = input.replacedBySessionId;
    doc.revokedReason = 'rotated';
    doc.updatedAt = now;

    const { refreshTokenHash: _hidden, ...entity } = doc;
    return entity;
  }

  override async markReuseAndRevokeFamily(
    tokenFamilyId: string,
    reusedSessionId: string,
  ): Promise<void> {
    const now = new Date();
    const reused = this.sessions.get(reusedSessionId);
    if (reused) {
      reused.revokedReason = 'token_reuse';
      reused.updatedAt = now;
    }
    for (const doc of this.sessions.values()) {
      if (doc.tokenFamilyId === tokenFamilyId && doc.revokedAt === null) {
        doc.revokedAt = now;
        doc.revokedReason = 'token_reuse';
        doc.updatedAt = now;
      }
    }
  }

  override async isFamilyReuseDetected(tokenFamilyId: string): Promise<boolean> {
    for (const doc of this.sessions.values()) {
      if (doc.tokenFamilyId === tokenFamilyId && doc.revokedReason === 'token_reuse') {
        return true;
      }
    }
    return false;
  }

  override async revokeSessionById(sessionId: string, reason = 'logout'): Promise<boolean> {
    const doc = this.sessions.get(sessionId);
    if (!doc || doc.revokedAt !== null) {
      return false;
    }
    doc.revokedAt = new Date();
    doc.revokedReason = reason;
    return true;
  }

  override async revokeFamily(tokenFamilyId: string, reason = 'logout'): Promise<number> {
    const now = new Date();
    let count = 0;
    for (const doc of this.sessions.values()) {
      if (doc.tokenFamilyId === tokenFamilyId && doc.revokedAt === null) {
        doc.revokedAt = now;
        doc.revokedReason = reason;
        count += 1;
      }
    }
    return count;
  }

  override async revokeAllForUser(
    userId: string,
  ): Promise<{ revokedCount: number; familyIds: string[] }> {
    const now = new Date();
    const families = new Set<string>();
    let revokedCount = 0;
    for (const doc of this.sessions.values()) {
      if (doc.userId === userId && doc.revokedAt === null) {
        if (doc.expiresAt > now) {
          families.add(doc.tokenFamilyId);
        }
        doc.revokedAt = now;
        doc.revokedReason = 'logout_all';
        revokedCount += 1;
      }
    }
    return { revokedCount, familyIds: Array.from(families) };
  }

  override async hasActiveFamily(userId: string, tokenFamilyId: string): Promise<boolean> {
    const now = new Date();
    for (const doc of this.sessions.values()) {
      if (
        doc.userId === userId &&
        doc.tokenFamilyId === tokenFamilyId &&
        doc.revokedAt === null &&
        doc.expiresAt > now
      ) {
        return true;
      }
    }
    return false;
  }

  override async listActiveSessionsForUser(
    userId: string,
    currentFamilyId: string,
    options?: { limit?: number; cursor?: string },
  ): Promise<PaginatedResult<PublicSessionDto>> {
    const limit = normalizePageLimit(options?.limit);
    const now = new Date();

    let active = Array.from(this.sessions.values())
      .filter((doc) => doc.userId === userId && doc.revokedAt === null && doc.expiresAt > now)
      .sort((a, b) => {
        const timeDiff = b.createdAt.getTime() - a.createdAt.getTime();
        return timeDiff !== 0 ? timeDiff : b.id.localeCompare(a.id);
      });

    if (options?.cursor) {
      const decoded = decodeCursor(options.cursor);
      active = active.filter(
        (doc) =>
          doc.createdAt.getTime() < decoded.createdAt.getTime() ||
          (doc.createdAt.getTime() === decoded.createdAt.getTime() &&
            doc.id.localeCompare(decoded.id) < 0),
      );
    }

    const slice = active.slice(0, limit + 1);
    const { items, meta } = buildCursorPageMeta(slice, limit, (item) => ({
      createdAt: item.createdAt,
      id: item.id,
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

export function extractCookiesFromResponse(response: Response): Record<string, string> {
  const cookies: Record<string, string> = {};
  const setCookies = response.headers.getSetCookie();
  for (const header of setCookies) {
    const [pair] = header.split(';');
    if (!pair) continue;
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = pair.slice(0, eqIndex).trim();
    const val = decodeURIComponent(pair.slice(eqIndex + 1).trim());
    cookies[key] = val;
  }
  return cookies;
}
