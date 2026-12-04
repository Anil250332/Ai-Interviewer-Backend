import type { MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { COOKIE_NAMES } from '../config/constants.js';
import { getCorsAllowedOrigins } from '../config/security.js';
import { AppError } from '../core/errors/app.error.js';
import { ERROR_CODES } from '../core/errors/error.codes.js';
import type { AppEnv } from '../core/types/context.types.js';
import { timingSafeEqualStrings } from '../utils/crypto.js';

export const CSRF_COOKIE_NAME = 'csrf_token';
export const CSRF_HEADER_NAME = 'x-csrf-token';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function extractOriginFromReferer(referer: string | undefined): string | null {
  if (!referer) {
    return null;
  }
  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}

/**
 * Rejects requests carrying an explicit untrusted Origin or cross-site Fetch Metadata
 * on state-changing routes. Allows non-browser requests without Origin unless requireOrigin is true.
 */
export function verifyOriginMiddleware(options?: {
  requireOrigin?: boolean;
}): MiddlewareHandler<AppEnv> {
  const requireOrigin = options?.requireOrigin ?? false;

  return async (c, next) => {
    if (!UNSAFE_METHODS.has(c.req.method.toUpperCase())) {
      await next();
      return;
    }

    const secFetchSite = c.req.header('sec-fetch-site')?.toLowerCase();
    if (secFetchSite === 'cross-site') {
      throw AppError.forbidden('Cross-site requests are not allowed', ERROR_CODES.CSRF_REJECTED);
    }

    const allowedOrigins = getCorsAllowedOrigins();
    const originHeader = c.req.header('origin');
    const refererOrigin = extractOriginFromReferer(c.req.header('referer'));
    const candidateOrigin = originHeader ?? refererOrigin;

    if (!candidateOrigin) {
      if (requireOrigin) {
        throw AppError.forbidden(
          'Origin verification required for cookie-authenticated requests',
          ERROR_CODES.ORIGIN_REJECTED,
        );
      }
      await next();
      return;
    }

    const normalizedOrigin = candidateOrigin.replace(/\/+$/, '');
    if (!allowedOrigins.includes(normalizedOrigin)) {
      throw AppError.forbidden('Untrusted request origin', ERROR_CODES.ORIGIN_REJECTED);
    }

    await next();
  };
}

/**
 * Protects cookie-authenticated state-changing endpoints (/refresh, /logout) using:
 * 1. Fetch Metadata (Sec-Fetch-Site) check
 * 2. Strict Origin allowlist verification (missing or untrusted origins rejected)
 * 3. Double-submit CSRF token verification (csrf_token cookie vs X-CSRF-Token header)
 */
export function cookieCsrfProtectionMiddleware(): MiddlewareHandler<AppEnv> {
  const originGuard = verifyOriginMiddleware({ requireOrigin: true });

  return async (c, next) => {
    await originGuard(c, async () => {
      const hasRefreshCookie = Boolean(getCookie(c, COOKIE_NAMES.REFRESH_TOKEN));
      const csrfCookie = getCookie(c, CSRF_COOKIE_NAME);
      const csrfHeader = c.req.header(CSRF_HEADER_NAME);

      if (hasRefreshCookie) {
        if (!csrfCookie || !csrfHeader || !timingSafeEqualStrings(csrfCookie, csrfHeader)) {
          throw AppError.forbidden('Invalid or missing CSRF token', ERROR_CODES.CSRF_REJECTED);
        }
      }

      await next();
    });
  };
}
