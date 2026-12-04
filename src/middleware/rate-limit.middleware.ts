import type { MiddlewareHandler } from 'hono';
import { rateLimiter } from 'hono-rate-limiter';
import { getEnv } from '../config/env.js';
import { RATE_LIMIT_POLICIES } from '../config/security.js';
import { getLogger } from '../core/logger/logger.js';
import { ERROR_CODES } from '../core/errors/error.codes.js';
import { buildErrorPayload } from '../core/responses/api.response.js';
import type { AppEnv } from '../core/types/context.types.js';
import { createRateLimitStore } from '../infrastructure/cache/rate-limit-store.js';
import { hashToken } from '../utils/crypto.js';

const registeredStores: Array<{ resetAll?: () => void | Promise<void> }> = [];

function createLimiter(options: {
  prefix: string;
  limit: number;
  windowMs: number;
  keyGenerator: (
    c: Parameters<Parameters<typeof rateLimiter<AppEnv>>[0]['keyGenerator']>[0],
  ) => string | Promise<string>;
  skipSuccessfulRequests?: boolean;
}): MiddlewareHandler<AppEnv> {
  const store = createRateLimitStore(options.prefix);
  registeredStores.push(store);

  return rateLimiter<AppEnv>({
    windowMs: options.windowMs,
    limit: options.limit,
    standardHeaders: 'draft-6',
    store,
    skipSuccessfulRequests: options.skipSuccessfulRequests ?? false,
    skip: (c) => {
      if (!getEnv().RATE_LIMIT_ENABLED) {
        return true;
      }
      return c.req.path === '/health' || c.req.path === '/ready';
    },
    keyGenerator: options.keyGenerator,
    handler: (c) => {
      const requestId = c.get('requestId') ?? 'unknown';
      const info = c.get('rateLimit');
      const retryAfterSeconds = info?.resetTime
        ? Math.max(1, Math.ceil((info.resetTime.getTime() - Date.now()) / 1000))
        : Math.ceil(options.windowMs / 1000);

      c.header('Retry-After', String(retryAfterSeconds));

      getLogger().warn(
        {
          event: 'rate_limit_exceeded',
          limiter: options.prefix,
          requestId,
          clientIp: c.get('clientIp'),
          path: c.req.path,
        },
        'Rate limit exceeded',
      );

      return c.json(
        buildErrorPayload({
          message: 'Too many requests, please try again later.',
          code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
          requestId,
        }),
        429,
      );
    },
  });
}

export const generalRateLimiter = createLimiter({
  prefix: 'rl_general',
  limit: RATE_LIMIT_POLICIES.general.limit,
  windowMs: RATE_LIMIT_POLICIES.general.windowMs,
  keyGenerator: (c) => {
    const user = c.get('user');
    return user ? `user:${user.id}` : `ip:${c.get('clientIp') ?? 'unknown'}`;
  },
});

export const loginIpRateLimiter = createLimiter({
  prefix: 'rl_login_ip',
  limit: RATE_LIMIT_POLICIES.login.limit,
  windowMs: RATE_LIMIT_POLICIES.login.windowMs,
  skipSuccessfulRequests: true,
  keyGenerator: (c) => `ip:${c.get('clientIp') ?? 'unknown'}`,
});

export const loginAccountRateLimiter = createLimiter({
  prefix: 'rl_login_acct',
  limit: RATE_LIMIT_POLICIES.login.limit * 2,
  windowMs: RATE_LIMIT_POLICIES.login.windowMs,
  skipSuccessfulRequests: true,
  keyGenerator: async (c) => {
    try {
      const contentType = c.req.header('content-type') ?? '';
      if (contentType.includes('application/json')) {
        const cloned: unknown = await c.req.raw
          .clone()
          .json()
          .catch(() => null);
        if (
          typeof cloned === 'object' &&
          cloned !== null &&
          'email' in cloned &&
          typeof cloned.email === 'string'
        ) {
          const normalized = cloned.email.trim().toLowerCase();
          if (normalized) {
            return `acct:${hashToken(normalized, getEnv().JWT_ACCESS_SECRET)}`;
          }
        }
      }
    } catch {
      // Fallback safely to IP key if body inspection fails
    }
    return `ip:${c.get('clientIp') ?? 'unknown'}`;
  },
});

export const registerRateLimiter = createLimiter({
  prefix: 'rl_register',
  limit: RATE_LIMIT_POLICIES.register.limit,
  windowMs: RATE_LIMIT_POLICIES.register.windowMs,
  keyGenerator: (c) => `ip:${c.get('clientIp') ?? 'unknown'}`,
});

export const refreshRateLimiter = createLimiter({
  prefix: 'rl_refresh',
  limit: RATE_LIMIT_POLICIES.refresh.limit,
  windowMs: RATE_LIMIT_POLICIES.refresh.windowMs,
  keyGenerator: (c) => `ip:${c.get('clientIp') ?? 'unknown'}`,
});

export async function resetAllRateLimitersForTesting(): Promise<void> {
  await Promise.all(registeredStores.map((store) => Promise.resolve(store.resetAll?.())));
}
