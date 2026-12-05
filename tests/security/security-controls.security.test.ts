import { Hono } from 'hono';
import { SignJWT } from 'jose';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { getEnv, resetEnvCacheForTesting } from '../../src/config/env.js';
import { ERROR_CODES } from '../../src/core/errors/error.codes.js';
import type { AppEnv } from '../../src/core/types/context.types.js';
import { revokedTokenFamilyCache } from '../../src/infrastructure/cache/rate-limit-store.js';
import { createAuthMiddleware } from '../../src/middleware/auth.middleware.js';
import { requireAdmin } from '../../src/middleware/authorization.middleware.js';
import { errorHandler } from '../../src/middleware/error.middleware.js';
import { resetAllRateLimitersForTesting } from '../../src/middleware/rate-limit.middleware.js';
import { signAccessToken, signRefreshToken } from '../../src/utils/jwt.js';
import {
  InMemorySessionRepository,
  InMemoryUserRepository,
  extractCookiesFromResponse,
} from '../helpers/in-memory-repositories.js';

const TRUSTED_ORIGIN = 'http://localhost:5173';

describe('Security controls verification suite', () => {
  const userRepository = new InMemoryUserRepository();
  const sessionRepository = new InMemorySessionRepository();

  function buildApp() {
    return createApp({
      userRepository,
      sessionRepository,
      checkReadiness: async () => true,
    });
  }

  beforeEach(async () => {
    userRepository.clear();
    sessionRepository.clear();
    revokedTokenFamilyCache.clear();
    await resetAllRateLimitersForTesting();
    process.env.TRUST_PROXY = 'false';
    process.env.RATE_LIMIT_ENABLED = 'true';
    resetEnvCacheForTesting();
  });

  it('blocks invalid JWT signatures, expired JWTs, wrong issuer/audience, and token confusion', async () => {
    const app = buildApp();
    const env = getEnv();

    const validRefresh = await signRefreshToken({
      userId: '66f1b8c2a9d1e0f123456789',
      sessionId: 's1',
      tokenFamilyId: 'f1',
    });

    const wrongIssuerJwt = await new SignJWT({ role: 'user', fid: 'f1', type: 'access' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('66f1b8c2a9d1e0f123456789')
      .setIssuer('evil-issuer')
      .setAudience(env.JWT_AUDIENCE)
      .setJti('j1')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(new TextEncoder().encode(env.JWT_ACCESS_SECRET));

    const wrongAudienceJwt = await new SignJWT({ role: 'user', fid: 'f1', type: 'access' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('66f1b8c2a9d1e0f123456789')
      .setIssuer(env.JWT_ISSUER)
      .setAudience('wrong-audience')
      .setJti('j2')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(new TextEncoder().encode(env.JWT_ACCESS_SECRET));

    const expiredJwt = await new SignJWT({ role: 'user', fid: 'f1', type: 'access' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('66f1b8c2a9d1e0f123456789')
      .setIssuer(env.JWT_ISSUER)
      .setAudience(env.JWT_AUDIENCE)
      .setJti('j3')
      .setIssuedAt(Math.floor(Date.now() / 1000) - 120)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 30)
      .sign(new TextEncoder().encode(env.JWT_ACCESS_SECRET));

    for (const token of [
      validRefresh.token,
      wrongIssuerJwt,
      wrongAudienceJwt,
      expiredJwt,
      'bad.jwt.sig',
    ]) {
      const res = await app.request('/api/v1/users/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(401);
    }
  });

  it('enforces RBAC and blocks privilege escalation & mass assignment', async () => {
    const app = buildApp();

    // Admin privilege escalation attempt during registration
    const adminRegRes = await app.request('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TRUSTED_ORIGIN },
      body: JSON.stringify({
        name: 'Attacker',
        email: 'attacker@example.com',
        password: 'StrongPassword123!',
        role: 'admin',
      }),
    });
    expect(adminRegRes.status).toBe(400);

    // Register normal user
    const regRes = await app.request('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TRUSTED_ORIGIN },
      body: JSON.stringify({
        name: 'Normal User',
        email: 'normal@example.com',
        password: 'StrongPassword123!',
      }),
    });
    const regBody = (await regRes.json()) as { data: { accessToken: string } };

    // Mass assignment attempt on PATCH /users/me
    const massAssignRes = await app.request('/api/v1/users/me', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regBody.data.accessToken}`,
        Origin: TRUSTED_ORIGIN,
      },
      body: JSON.stringify({
        name: 'Normal User',
        role: 'admin',
        isActive: false,
      }),
    });
    expect(massAssignRes.status).toBe(400);

    // RBAC guard test
    const rbacApp = new Hono<AppEnv>();
    rbacApp.onError(errorHandler);
    rbacApp.get('/admin-only', createAuthMiddleware(), requireAdmin(), (c) => c.json({ ok: true }));

    const userJwt = await signAccessToken({
      userId: '66f1b8c2a9d1e0f123456789',
      role: 'user',
      tokenFamilyId: 'fam-user',
    });
    const adminJwt = await signAccessToken({
      userId: '66f1b8c2a9d1e0f123456790',
      role: 'admin',
      tokenFamilyId: 'fam-admin',
    });

    expect(
      (
        await rbacApp.request('/admin-only', {
          headers: { Authorization: `Bearer ${userJwt.token}` },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await rbacApp.request('/admin-only', {
          headers: { Authorization: `Bearer ${adminJwt.token}` },
        })
      ).status,
    ).toBe(200);
  });

  it('rejects NoSQL injection, prototype pollution keys, malformed JSON, and oversized payloads', async () => {
    const app = buildApp();

    // NoSQL operator injection
    const nosqlRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TRUSTED_ORIGIN },
      body: JSON.stringify({
        email: { $gt: '' },
        password: { $ne: null },
      }),
    });
    expect(nosqlRes.status).toBe(400);

    // Prototype pollution key inside strict JSON payload
    const protoRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TRUSTED_ORIGIN },
      body: '{"email":"a@example.com","password":"Password123","__proto__":{"polluted":true}}',
    });
    expect(protoRes.status).toBe(400);

    // Malformed JSON
    const malformedRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TRUSTED_ORIGIN },
      body: '{"email": "broken"',
    });
    expect(malformedRes.status).toBe(400);
    expect(await malformedRes.json()).toMatchObject({ code: ERROR_CODES.MALFORMED_JSON });

    // Oversized auth payload (>16 KiB)
    const oversizedRes = await app.request('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TRUSTED_ORIGIN },
      body: JSON.stringify({
        name: 'A'.repeat(20_000),
        email: 'big@example.com',
        password: 'StrongPassword123!',
      }),
    });
    expect(oversizedRes.status).toBe(413);
    expect(await oversizedRes.json()).toMatchObject({ code: ERROR_CODES.PAYLOAD_TOO_LARGE });
  });

  it('enforces CSRF protection, strict Origin verification, and CORS allowlist', async () => {
    const app = buildApp();

    const regRes = await app.request('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TRUSTED_ORIGIN },
      body: JSON.stringify({
        name: 'Csrf User',
        email: 'csrf@example.com',
        password: 'StrongPassword123!',
      }),
    });
    const cookies = extractCookiesFromResponse(regRes);

    // Untrusted origin on login rejected with 403
    const untrustedLogin = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil-attacker.example' },
      body: JSON.stringify({ email: 'csrf@example.com', password: 'StrongPassword123!' }),
    });
    expect(untrustedLogin.status).toBe(403);
    expect(await untrustedLogin.json()).toMatchObject({ code: ERROR_CODES.ORIGIN_REJECTED });

    // CORS does not reflect untrusted origin
    const preflightRes = await app.request('/api/v1/auth/login', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil-attacker.example' },
    });
    expect(preflightRes.headers.get('access-control-allow-origin')).toBeNull();

    // Missing Origin on cookie-authenticated refresh rejected
    const missingOriginRefresh = await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        Cookie: `refresh_token=${cookies.refresh_token}; csrf_token=${cookies.csrf_token}`,
        'X-CSRF-Token': cookies.csrf_token ?? '',
      },
    });
    expect(missingOriginRefresh.status).toBe(403);

    // Sec-Fetch-Site: cross-site rejected
    const crossSiteRefresh = await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        Origin: TRUSTED_ORIGIN,
        'Sec-Fetch-Site': 'cross-site',
        Cookie: `refresh_token=${cookies.refresh_token}; csrf_token=${cookies.csrf_token}`,
        'X-CSRF-Token': cookies.csrf_token ?? '',
      },
    });
    expect(crossSiteRefresh.status).toBe(403);

    // Missing/mismatched CSRF header rejected
    const badCsrfRefresh = await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        Origin: TRUSTED_ORIGIN,
        Cookie: `refresh_token=${cookies.refresh_token}; csrf_token=${cookies.csrf_token}`,
        'X-CSRF-Token': 'wrong-token',
      },
    });
    expect(badCsrfRefresh.status).toBe(403);
    expect(await badCsrfRefresh.json()).toMatchObject({ code: ERROR_CODES.CSRF_REJECTED });
  });

  it('detects refresh token reuse and revokes entire session family', async () => {
    const app = buildApp();

    const regRes = await app.request('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TRUSTED_ORIGIN },
      body: JSON.stringify({
        name: 'Reuse Victim',
        email: 'victim@example.com',
        password: 'StrongPassword123!',
      }),
    });
    const initialCookies = extractCookiesFromResponse(regRes);

    // Legitimate rotation
    const refresh1 = await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        Origin: TRUSTED_ORIGIN,
        Cookie: `refresh_token=${initialCookies.refresh_token}; csrf_token=${initialCookies.csrf_token}`,
        'X-CSRF-Token': initialCookies.csrf_token ?? '',
      },
    });
    expect(refresh1.status).toBe(200);
    const refresh1Cookies = extractCookiesFromResponse(refresh1);
    const refresh1Body = (await refresh1.json()) as { data: { accessToken: string } };

    // Attacker replays old refresh token -> triggers family revocation
    const replayRes = await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        Origin: TRUSTED_ORIGIN,
        Cookie: `refresh_token=${initialCookies.refresh_token}; csrf_token=${initialCookies.csrf_token}`,
        'X-CSRF-Token': initialCookies.csrf_token ?? '',
      },
    });
    expect(replayRes.status).toBe(401);
    expect(await replayRes.json()).toMatchObject({ code: ERROR_CODES.TOKEN_REUSED });

    // Legitimate rotated token & access token are now both invalidated
    const subsequentUse = await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        Origin: TRUSTED_ORIGIN,
        Cookie: `refresh_token=${refresh1Cookies.refresh_token}; csrf_token=${refresh1Cookies.csrf_token}`,
        'X-CSRF-Token': refresh1Cookies.csrf_token ?? '',
      },
    });
    expect(subsequentUse.status).toBe(401);

    const revokedAccessRes = await app.request('/api/v1/users/me', {
      headers: { Authorization: `Bearer ${refresh1Body.data.accessToken}` },
    });
    expect(revokedAccessRes.status).toBe(401);
  });

  it('enforces rate limits and cannot be bypassed via spoofed forwarding headers', async () => {
    const app = buildApp();

    // 5 failed login attempts allowed; 6th returns 429 even when spoofing X-Forwarded-For
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const res = await app.request('/api/v1/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: TRUSTED_ORIGIN,
          'X-Forwarded-For': `203.0.113.${attempt}`,
          'CF-Connecting-IP': `198.51.100.${attempt}`,
        },
        body: JSON.stringify({
          email: `user${attempt}@example.com`,
          password: 'WrongPassword123!',
        }),
      });
      expect(res.status).toBe(401);
    }

    const blockedRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: TRUSTED_ORIGIN,
        'X-Forwarded-For': '203.0.113.250',
        'CF-Connecting-IP': '198.51.100.250',
      },
      body: JSON.stringify({
        email: 'user99@example.com',
        password: 'WrongPassword123!',
      }),
    });
    expect(blockedRes.status).toBe(429);
    expect(blockedRes.headers.get('retry-after')).toBeTruthy();
    expect(blockedRes.headers.get('ratelimit-limit')).toBe('5');
    expect(await blockedRes.json()).toMatchObject({ code: ERROR_CODES.RATE_LIMIT_EXCEEDED });
  });
});
