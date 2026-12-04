import { beforeEach, describe, expect, it } from 'vitest';
import { ERROR_CODES } from '../../src/core/errors/error.codes.js';
import { revokedTokenFamilyCache } from '../../src/infrastructure/cache/rate-limit-store.js';
import { AuthRepository } from '../../src/modules/auth/auth.repository.js';
import { AuthService } from '../../src/modules/auth/auth.service.js';
import { UserService } from '../../src/modules/user/user.service.js';
import { verifyAccessToken, verifyRefreshToken } from '../../src/utils/jwt.js';
import {
  InMemorySessionRepository,
  InMemoryUserRepository,
} from '../helpers/in-memory-repositories.js';

describe('AuthService and UserService unit tests', () => {
  const userRepository = new InMemoryUserRepository();
  const sessionRepository = new InMemorySessionRepository();
  const authRepository = new AuthRepository(userRepository, sessionRepository);
  const authService = new AuthService(authRepository);
  const userService = new UserService(userRepository);

  beforeEach(() => {
    userRepository.clear();
    sessionRepository.clear();
    revokedTokenFamilyCache.clear();
  });

  it('registers user with normalized email and role=user, and blocks duplicates', async () => {
    const result = await authService.register({
      name: '  Jordan Lee  ',
      email: 'Jordan.Lee@Example.COM',
      password: 'ValidPassword123',
    });

    expect(result.user.email).toBe('jordan.lee@example.com');
    expect(result.user.name).toBe('Jordan Lee');
    expect(result.user.role).toBe('user');

    const accessClaims = await verifyAccessToken(result.accessToken);
    const refreshClaims = await verifyRefreshToken(result.refreshToken);
    expect(accessClaims.sub).toBe(result.user.id);
    expect(refreshClaims.fid).toBe(accessClaims.fid);

    await expect(
      authService.register({
        name: 'Duplicate',
        email: 'jordan.lee@example.com',
        password: 'ValidPassword123',
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.EMAIL_ALREADY_EXISTS,
    });
  });

  it('rotates refresh tokens, revokes family on reuse, and handles concurrent refresh atomically', async () => {
    const registered = await authService.register({
      name: 'Taylor Kim',
      email: 'taylor@example.com',
      password: 'ValidPassword123',
    });

    const rotated = await authService.refresh(registered.refreshToken);
    expect(rotated.accessToken).toBeTypeOf('string');
    expect(rotated.refreshToken).not.toBe(registered.refreshToken);

    // Reusing already-rotated token revokes entire family
    await expect(authService.refresh(registered.refreshToken)).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.TOKEN_REUSED,
    });

    // Even the previously minted new refresh token is now revoked
    await expect(authService.refresh(rotated.refreshToken)).rejects.toMatchObject({
      statusCode: 401,
    });

    // Concurrent refresh race: login fresh and fire two parallel refreshes
    const loggedIn = await authService.login({
      email: 'taylor@example.com',
      password: 'ValidPassword123',
    });

    const outcomes = await Promise.allSettled([
      authService.refresh(loggedIn.refreshToken),
      authService.refresh(loggedIn.refreshToken),
    ]);
    const fulfilledCount = outcomes.filter((o) => o.status === 'fulfilled').length;
    const rejectedCount = outcomes.filter((o) => o.status === 'rejected').length;
    expect(fulfilledCount).toBe(1);
    expect(rejectedCount).toBe(1);
  });

  it('rejects invalid credentials and inactive accounts with generic errors', async () => {
    const reg = await authService.register({
      name: 'Samira Patel',
      email: 'samira@example.com',
      password: 'ValidPassword123',
    });

    await expect(
      authService.login({ email: 'missing@example.com', password: 'ValidPassword123' }),
    ).rejects.toMatchObject({ statusCode: 401, code: ERROR_CODES.INVALID_CREDENTIALS });

    await expect(
      authService.login({ email: 'samira@example.com', password: 'WrongPassword123' }),
    ).rejects.toMatchObject({ statusCode: 401, code: ERROR_CODES.INVALID_CREDENTIALS });

    userRepository.setUserActive(reg.user.id, false);
    await expect(
      authService.login({ email: 'samira@example.com', password: 'ValidPassword123' }),
    ).rejects.toMatchObject({ statusCode: 401, code: ERROR_CODES.INVALID_CREDENTIALS });
  });

  it('lists active sessions, revokes single and all sessions, and updates user profile', async () => {
    const first = await authService.register({
      name: 'Morgan Gray',
      email: 'morgan@example.com',
      password: 'ValidPassword123',
    });
    const second = await authService.login({
      email: 'morgan@example.com',
      password: 'ValidPassword123',
    });

    const claimsSecond = await verifyAccessToken(second.accessToken);
    const sessions = await authService.listActiveSessions(first.user.id, claimsSecond.fid, {
      limit: 10,
    });
    expect(sessions.items).toHaveLength(2);
    expect(sessions.items.some((s) => s.isCurrent)).toBe(true);

    await authService.logout({ rawRefreshToken: first.refreshToken });
    const afterSingleLogout = await authService.listActiveSessions(first.user.id, claimsSecond.fid);
    expect(afterSingleLogout.items).toHaveLength(1);

    const logoutAllRes = await authService.logoutAll(first.user.id);
    expect(logoutAllRes.revokedSessions).toBe(1);

    const profile = await userService.updateCurrentUserProfile(first.user.id, {
      name: 'Morgan Updated',
    });
    expect(profile.name).toBe('Morgan Updated');
  });
});
