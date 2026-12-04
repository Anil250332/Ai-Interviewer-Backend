import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { resetEnvCacheForTesting } from '../../src/config/env.js';
import { ERROR_CODES } from '../../src/core/errors/error.codes.js';
import { revokedTokenFamilyCache } from '../../src/infrastructure/cache/rate-limit-store.js';
import { resetAllRateLimitersForTesting } from '../../src/middleware/rate-limit.middleware.js';
import {
  InMemorySessionRepository,
  InMemoryUserRepository,
  extractCookiesFromResponse,
} from '../helpers/in-memory-repositories.js';

const TRUSTED_ORIGIN = 'http://localhost:5173';

describe('HTTP API Pipeline Integration (In-Memory Repositories)', () => {
  const userRepository = new InMemoryUserRepository();
  const sessionRepository = new InMemorySessionRepository();

  function buildTestApp(ready = true) {
    return createApp({
      userRepository,
      sessionRepository,
      checkReadiness: async () => ready,
    });
  }

  beforeEach(async () => {
    userRepository.clear();
    sessionRepository.clear();
    revokedTokenFamilyCache.clear();
    await resetAllRateLimitersForTesting();
    process.env.API_DOCS_ENABLED = 'true';
    resetEnvCacheForTesting();
  });

  it('serves /health, /ready (200 and 503), /api/v1, /openapi.json, and /docs with CSP nonce', async () => {
    const app = buildTestApp(true);

    const healthRes = await app.request('/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(await healthRes.json()).toMatchObject({
      success: true,
      data: { status: 'ok' },
    });

    const readyRes = await app.request('/ready');
    expect(readyRes.status).toBe(200);
    expect(await readyRes.json()).toMatchObject({
      success: true,
      data: { status: 'ready', database: 'connected' },
    });

    const unreadyApp = buildTestApp(false);
    const unreadyRes = await unreadyApp.request('/ready');
    expect(unreadyRes.status).toBe(503);
    expect(await unreadyRes.json()).toMatchObject({
      success: false,
      code: ERROR_CODES.DATABASE_UNAVAILABLE,
    });

    const v1Res = await app.request('/api/v1');
    expect(v1Res.status).toBe(200);

    const specRes = await app.request('/openapi.json');
    expect(specRes.status).toBe(200);
    const spec = (await specRes.json()) as { openapi: string; paths: Record<string, unknown> };
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.paths['/api/v1/auth/login']).toBeDefined();
    expect(spec.paths['/api/v1/users/me']).toBeDefined();

    const docsRes = await app.request('/docs');
    expect(docsRes.status).toBe(200);
    expect(docsRes.headers.get('content-security-policy')).toContain('https://cdn.jsdelivr.net');
    expect(docsRes.headers.get('content-security-policy')).toContain("'nonce-");

    // Disabled docs in production mode
    process.env.API_DOCS_ENABLED = 'false';
    resetEnvCacheForTesting();
    const prodDocsApp = buildTestApp(true);
    expect((await prodDocsApp.request('/docs')).status).toBe(404);
    expect((await prodDocsApp.request('/openapi.json')).status).toBe(404);
  });

  it('executes complete auth lifecycle: register, duplicate 409, login, /users/me, refresh rotation, sessions, logout', async () => {
    const app = buildTestApp(true);

    // 1. Register
    const regRes = await app.request('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TRUSTED_ORIGIN },
      body: JSON.stringify({
        name: 'Alex Rivera',
        email: 'alex@example.com',
        password: 'SecurePassword123!',
      }),
    });
    expect(regRes.status).toBe(201);
    const regBody = (await regRes.json()) as {
      success: boolean;
      data: { accessToken: string; csrfToken: string; user: { email: string; role: string } };
    };
    expect(regBody.success).toBe(true);
    expect(regBody.data.user.email).toBe('alex@example.com');
    expect(regBody.data.user.role).toBe('user');
    expect(JSON.stringify(regBody)).not.toContain('passwordHash');

    const regCookies = extractCookiesFromResponse(regRes);
    expect(regCookies.refresh_token).toBeTruthy();
    expect(regCookies.csrf_token).toBe(regBody.data.csrfToken);

    // Verify restricted HttpOnly cookie attributes
    const rawSetCookies = regRes.headers.getSetCookie().join(' | ');
    expect(rawSetCookies).toContain('HttpOnly');
    expect(rawSetCookies).toContain('Path=/api/v1/auth');
    expect(rawSetCookies).toContain('SameSite=Lax');

    // 2. Duplicate registration returns 409
    const dupRes = await app.request('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TRUSTED_ORIGIN },
      body: JSON.stringify({
        name: 'Alex Rivera',
        email: 'alex@example.com',
        password: 'SecurePassword123!',
      }),
    });
    expect(dupRes.status).toBe(409);

    // 3. Profile retrieval and update
    const meRes = await app.request('/api/v1/users/me', {
      headers: { Authorization: `Bearer ${regBody.data.accessToken}` },
    });
    expect(meRes.status).toBe(200);

    const patchRes = await app.request('/api/v1/users/me', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regBody.data.accessToken}`,
        Origin: TRUSTED_ORIGIN,
      },
      body: JSON.stringify({ name: 'Alex Updated' }),
    });
    expect(patchRes.status).toBe(200);
    expect((await patchRes.json()) as { data: { name: string } }).toMatchObject({
      data: { name: 'Alex Updated' },
    });

    // 4. Refresh token rotation
    const refreshRes = await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        Origin: TRUSTED_ORIGIN,
        Cookie: `refresh_token=${regCookies.refresh_token}; csrf_token=${regCookies.csrf_token}`,
        'X-CSRF-Token': regCookies.csrf_token ?? '',
      },
    });
    expect(refreshRes.status).toBe(200);
    const refreshBody = (await refreshRes.json()) as {
      data: { accessToken: string; csrfToken: string };
    };
    const rotatedCookies = extractCookiesFromResponse(refreshRes);
    expect(rotatedCookies.refresh_token).toBeTruthy();
    expect(rotatedCookies.refresh_token).not.toBe(regCookies.refresh_token);

    // 5. Active sessions list
    const sessionsRes = await app.request('/api/v1/auth/sessions', {
      headers: { Authorization: `Bearer ${refreshBody.data.accessToken}` },
    });
    expect(sessionsRes.status).toBe(200);
    const sessionsBody = (await sessionsRes.json()) as {
      data: Array<{ sessionId: string }>;
      meta: { limit: number; hasNextPage: boolean };
    };
    expect(sessionsBody.data).toHaveLength(1);

    // 6. Logout revokes session and invalidates access token immediately
    const logoutRes = await app.request('/api/v1/auth/logout', {
      method: 'POST',
      headers: {
        Origin: TRUSTED_ORIGIN,
        Cookie: `refresh_token=${rotatedCookies.refresh_token}; csrf_token=${rotatedCookies.csrf_token}`,
        'X-CSRF-Token': rotatedCookies.csrf_token ?? '',
      },
    });
    expect(logoutRes.status).toBe(200);

    const revokedAccessCheck = await app.request('/api/v1/users/me', {
      headers: { Authorization: `Bearer ${refreshBody.data.accessToken}` },
    });
    expect(revokedAccessCheck.status).toBe(401);

    // 7. Invalid login returns 401
    const badLoginRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TRUSTED_ORIGIN },
      body: JSON.stringify({
        email: 'alex@example.com',
        password: 'WrongPassword123!',
      }),
    });
    expect(badLoginRes.status).toBe(401);

    // 8. Valid login + logout-all
    const loginRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TRUSTED_ORIGIN },
      body: JSON.stringify({
        email: 'alex@example.com',
        password: 'SecurePassword123!',
      }),
    });
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as { data: { accessToken: string } };

    const logoutAllRes = await app.request('/api/v1/auth/logout-all', {
      method: 'POST',
      headers: {
        Origin: TRUSTED_ORIGIN,
        Authorization: `Bearer ${loginBody.data.accessToken}`,
      },
    });
    expect(logoutAllRes.status).toBe(200);
    expect((await logoutAllRes.json()) as { data: { revokedSessions: number } }).toMatchObject({
      data: { revokedSessions: 1 },
    });
  });
});
