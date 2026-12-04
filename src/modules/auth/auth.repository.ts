import type { PaginatedResult } from '../../core/types/common.types.js';
import type { SessionRepository } from '../session/session.repository.js';
import type {
  ClaimRotationInput,
  CreateSessionInput,
  PublicSessionDto,
  SessionEntity,
} from '../session/session.types.js';
import type { UserRepository } from '../user/user.repository.js';
import type { CreateUserInput, PublicUserDto, UserEntity } from '../user/user.types.js';

export class AuthRepository {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly sessionRepository: SessionRepository,
  ) {}

  findAuthUserByEmail(normalizedEmail: string): Promise<UserEntity | null> {
    return this.userRepository.findAuthByEmail(normalizedEmail);
  }

  findActivePublicUserById(userId: string): Promise<PublicUserDto | null> {
    return this.userRepository.findActivePublicById(userId);
  }

  existsUserByEmail(normalizedEmail: string): Promise<boolean> {
    return this.userRepository.existsByEmail(normalizedEmail);
  }

  async registerUserWithSession(
    userInput: CreateUserInput,
    buildSessionInput: (userId: string) => Promise<CreateSessionInput> | CreateSessionInput,
  ): Promise<{ user: PublicUserDto; session: SessionEntity }> {
    const user = await this.userRepository.createUser(userInput);
    try {
      const sessionInput = await buildSessionInput(user.id);
      const session = await this.sessionRepository.createSession(sessionInput);
      return { user, session };
    } catch (error) {
      // Compensating cleanup so failed initial session write never leaves an orphaned user
      await this.userRepository.deleteById(user.id).catch(() => undefined);
      throw error;
    }
  }

  createSession(input: CreateSessionInput): Promise<SessionEntity> {
    return this.sessionRepository.createSession(input);
  }

  updateUserPasswordHash(userId: string, passwordHash: string): Promise<void> {
    return this.userRepository.updatePasswordHashById(userId, passwordHash);
  }

  claimSessionForRotation(input: ClaimRotationInput): Promise<SessionEntity | null> {
    return this.sessionRepository.claimForRotation(input);
  }

  findSessionByIdAndUser(sessionId: string, userId: string): Promise<SessionEntity | null> {
    return this.sessionRepository.findBySessionIdAndUser(sessionId, userId);
  }

  markReuseAndRevokeFamily(tokenFamilyId: string, reusedSessionId: string): Promise<void> {
    return this.sessionRepository.markReuseAndRevokeFamily(tokenFamilyId, reusedSessionId);
  }

  isFamilyReuseDetected(tokenFamilyId: string): Promise<boolean> {
    return this.sessionRepository.isFamilyReuseDetected(tokenFamilyId);
  }

  revokeSessionById(sessionId: string, reason?: string): Promise<boolean> {
    return this.sessionRepository.revokeSessionById(sessionId, reason);
  }

  revokeFamily(tokenFamilyId: string, reason?: string): Promise<number> {
    return this.sessionRepository.revokeFamily(tokenFamilyId, reason);
  }

  revokeAllUserSessions(userId: string): Promise<{ revokedCount: number; familyIds: string[] }> {
    return this.sessionRepository.revokeAllForUser(userId);
  }

  listUserActiveSessions(
    userId: string,
    currentFamilyId: string,
    options?: { limit?: number; cursor?: string },
  ): Promise<PaginatedResult<PublicSessionDto>> {
    return this.sessionRepository.listActiveSessionsForUser(userId, currentFamilyId, options);
  }
}
