import { getEnv } from '../../config/env.js';
import { AppError } from '../../core/errors/app.error.js';
import { ERROR_CODES } from '../../core/errors/error.codes.js';
import { getLogger } from '../../core/logger/logger.js';
import type { AuthenticatedUser, PaginatedResult } from '../../core/types/common.types.js';
import { revokedTokenFamilyCache } from '../../infrastructure/cache/rate-limit-store.js';
import { generateRandomSecret, generateTokenId, hashToken } from '../../utils/crypto.js';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../../utils/jwt.js';
import { hashPassword, needsPasswordRehash, verifyPassword } from '../../utils/password.js';
import type { PublicSessionDto } from '../session/session.types.js';
import type { PublicUserDto } from '../user/user.types.js';
import type { AuthRepository } from './auth.repository.js';
import type { AuthResult, AuthTokenBundle, LoginInput, RegisterInput } from './auth.types.js';

// Syntactically valid Argon2id PHC hash matching ARGON2_OPTIONS to equalize missing-user verify timing
const DUMMY_ARGON2_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export class AuthService {
  constructor(private readonly authRepository: AuthRepository) {}

  private async issueTokenBundle(params: {
    userId: string;
    role: 'user' | 'admin';
    sessionId: string;
    tokenFamilyId: string;
  }): Promise<{ bundle: AuthTokenBundle; refreshTokenHash: string; expiresAt: Date }> {
    const env = getEnv();
    const [access, refresh] = await Promise.all([
      signAccessToken({
        userId: params.userId,
        role: params.role,
        tokenFamilyId: params.tokenFamilyId,
      }),
      signRefreshToken({
        userId: params.userId,
        sessionId: params.sessionId,
        tokenFamilyId: params.tokenFamilyId,
      }),
    ]);

    const refreshTokenHash = hashToken(refresh.token, env.JWT_REFRESH_SECRET);
    const csrfToken = generateRandomSecret(32);

    return {
      bundle: {
        accessToken: access.token,
        refreshToken: refresh.token,
        csrfToken,
        tokenType: 'Bearer',
        expiresIn: Math.floor(access.expiresInMs / 1000),
      },
      refreshTokenHash,
      expiresAt: refresh.expiresAt,
    };
  }

  async register(input: RegisterInput): Promise<AuthResult> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const exists = await this.authRepository.existsUserByEmail(normalizedEmail);
    if (exists) {
      throw AppError.conflict(
        'An account with this email already exists',
        ERROR_CODES.EMAIL_ALREADY_EXISTS,
      );
    }

    const passwordHash = await hashPassword(input.password);
    const sessionId = generateTokenId();
    const tokenFamilyId = generateTokenId();

    let issuedBundle: AuthTokenBundle | null = null;

    const { user } = await this.authRepository.registerUserWithSession(
      {
        name: input.name.trim(),
        email: normalizedEmail,
        passwordHash,
        role: 'user',
      },
      async (userId) => {
        const issued = await this.issueTokenBundle({
          userId,
          role: 'user',
          sessionId,
          tokenFamilyId,
        });
        issuedBundle = issued.bundle;
        return {
          userId,
          sessionId,
          tokenFamilyId,
          refreshTokenHash: issued.refreshTokenHash,
          expiresAt: issued.expiresAt,
        };
      },
    );

    if (!issuedBundle) {
      throw AppError.internal('Failed to issue authentication tokens');
    }

    getLogger().info({ event: 'auth_register_success', userId: user.id }, 'User registered');

    return {
      user,
      ...(issuedBundle as AuthTokenBundle),
    };
  }

  async login(input: LoginInput): Promise<AuthResult> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const userEntity = await this.authRepository.findAuthUserByEmail(normalizedEmail);

    if (!userEntity) {
      await verifyPassword(DUMMY_ARGON2_HASH, input.password);
      getLogger().warn({ event: 'auth_login_failed' }, 'Login failed for unknown account');
      throw AppError.unauthorized('Invalid email or password', ERROR_CODES.INVALID_CREDENTIALS);
    }

    const isPasswordValid = await verifyPassword(userEntity.passwordHash, input.password);
    if (!isPasswordValid || !userEntity.isActive) {
      getLogger().warn(
        { event: 'auth_login_failed', userId: userEntity.id },
        'Login failed due to invalid credentials or inactive account',
      );
      throw AppError.unauthorized('Invalid email or password', ERROR_CODES.INVALID_CREDENTIALS);
    }

    if (needsPasswordRehash(userEntity.passwordHash)) {
      const upgradedHash = await hashPassword(input.password);
      await this.authRepository.updateUserPasswordHash(userEntity.id, upgradedHash);
    }

    const sessionId = generateTokenId();
    const tokenFamilyId = generateTokenId();
    const issued = await this.issueTokenBundle({
      userId: userEntity.id,
      role: userEntity.role,
      sessionId,
      tokenFamilyId,
    });

    await this.authRepository.createSession({
      userId: userEntity.id,
      sessionId,
      tokenFamilyId,
      refreshTokenHash: issued.refreshTokenHash,
      expiresAt: issued.expiresAt,
    });

    const publicUser: PublicUserDto = {
      id: userEntity.id,
      name: userEntity.name,
      email: userEntity.email,
      role: userEntity.role,
      isActive: userEntity.isActive,
      createdAt: userEntity.createdAt.toISOString(),
      updatedAt: userEntity.updatedAt.toISOString(),
    };

    getLogger().info({ event: 'auth_login_success', userId: userEntity.id }, 'User logged in');

    return {
      user: publicUser,
      ...issued.bundle,
    };
  }

  async refresh(rawRefreshToken: string): Promise<AuthTokenBundle> {
    const claims = await verifyRefreshToken(rawRefreshToken);
    const env = getEnv();
    const currentTokenHash = hashToken(rawRefreshToken, env.JWT_REFRESH_SECRET);
    const nextSessionId = generateTokenId();

    const claimedSession = await this.authRepository.claimSessionForRotation({
      sessionId: claims.sid,
      userId: claims.sub,
      tokenFamilyId: claims.fid,
      refreshTokenHash: currentTokenHash,
      replacedBySessionId: nextSessionId,
    });

    if (!claimedSession) {
      const existing = await this.authRepository.findSessionByIdAndUser(claims.sid, claims.sub);
      if (existing && existing.revokedAt !== null && existing.replacedBy !== null) {
        const replacementSession = await this.authRepository.findSessionByIdAndUser(
          existing.replacedBy,
          claims.sub,
        );

        // If the replacement session does not exist yet, an in-flight concurrent refresh won the lock.
        // Reject this duplicate request without falsely revoking the in-flight rotation.
        if (!replacementSession) {
          throw AppError.unauthorized(
            'Concurrent refresh already in progress',
            ERROR_CODES.INVALID_TOKEN,
          );
        }

        await this.authRepository.markReuseAndRevokeFamily(claims.fid, claims.sid);
        revokedTokenFamilyCache.markRevoked(claims.fid);
        getLogger().error(
          {
            event: 'auth_refresh_token_reuse_detected',
            userId: claims.sub,
            tokenFamilyId: claims.fid,
            sessionId: claims.sid,
          },
          'Refresh token reuse detected; session family revoked',
        );
        throw AppError.unauthorized(
          'Refresh token reuse detected. Please log in again.',
          ERROR_CODES.TOKEN_REUSED,
        );
      }

      throw AppError.unauthorized(
        'Refresh session is invalid or expired',
        ERROR_CODES.INVALID_TOKEN,
      );
    }

    const activeUser = await this.authRepository.findActivePublicUserById(claims.sub);
    if (!activeUser) {
      await this.authRepository.revokeFamily(claims.fid, 'inactive_user');
      revokedTokenFamilyCache.markRevoked(claims.fid);
      throw AppError.unauthorized('User account is inactive', ERROR_CODES.UNAUTHORIZED);
    }

    const issued = await this.issueTokenBundle({
      userId: activeUser.id,
      role: activeUser.role,
      sessionId: nextSessionId,
      tokenFamilyId: claims.fid,
    });

    await this.authRepository.createSession({
      userId: activeUser.id,
      sessionId: nextSessionId,
      tokenFamilyId: claims.fid,
      refreshTokenHash: issued.refreshTokenHash,
      expiresAt: issued.expiresAt,
    });

    const concurrentReuseDetected = await this.authRepository.isFamilyReuseDetected(claims.fid);
    if (concurrentReuseDetected) {
      await this.authRepository.revokeFamily(claims.fid, 'token_reuse');
      revokedTokenFamilyCache.markRevoked(claims.fid);
      throw AppError.unauthorized(
        'Refresh token reuse detected. Please log in again.',
        ERROR_CODES.TOKEN_REUSED,
      );
    }

    getLogger().info(
      { event: 'auth_token_rotated', userId: activeUser.id, tokenFamilyId: claims.fid },
      'Refresh token rotated',
    );

    return issued.bundle;
  }

  async logout(params: {
    rawRefreshToken?: string;
    authenticatedUser?: AuthenticatedUser;
  }): Promise<void> {
    if (params.rawRefreshToken) {
      try {
        const claims = await verifyRefreshToken(params.rawRefreshToken);
        await this.authRepository.revokeFamily(claims.fid, 'logout');
        revokedTokenFamilyCache.markRevoked(claims.fid);
        getLogger().info(
          { event: 'auth_logout_success', userId: claims.sub, tokenFamilyId: claims.fid },
          'Session logged out via refresh token',
        );
        return;
      } catch {
        if (!params.authenticatedUser) {
          throw AppError.unauthorized('Invalid or expired session', ERROR_CODES.INVALID_TOKEN);
        }
      }
    }

    if (params.authenticatedUser) {
      await this.authRepository.revokeFamily(params.authenticatedUser.tokenFamilyId, 'logout');
      revokedTokenFamilyCache.markRevoked(params.authenticatedUser.tokenFamilyId);
      getLogger().info(
        {
          event: 'auth_logout_success',
          userId: params.authenticatedUser.id,
          tokenFamilyId: params.authenticatedUser.tokenFamilyId,
        },
        'Session logged out via access token',
      );
      return;
    }

    throw AppError.unauthorized('Authentication required to log out');
  }

  async logoutAll(userId: string): Promise<{ revokedSessions: number }> {
    const { revokedCount, familyIds } = await this.authRepository.revokeAllUserSessions(userId);
    for (const familyId of familyIds) {
      revokedTokenFamilyCache.markRevoked(familyId);
    }

    getLogger().info(
      { event: 'auth_logout_all_success', userId, revokedCount },
      'All user sessions revoked',
    );

    return { revokedSessions: revokedCount };
  }

  async listActiveSessions(
    userId: string,
    currentFamilyId: string,
    options?: { limit?: number; cursor?: string },
  ): Promise<PaginatedResult<PublicSessionDto>> {
    return this.authRepository.listUserActiveSessions(userId, currentFamilyId, options);
  }
}
