import type { MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { timeout } from 'hono/timeout';
import { BODY_LIMITS, TIMEOUTS } from '../config/constants.js';
import { getEnv } from '../config/env.js';
import {
  API_CSP_DIRECTIVES,
  buildDocsCspHeader,
  getCorsAllowedOrigins,
} from '../config/security.js';
import { AppError } from '../core/errors/app.error.js';
import { ERROR_CODES } from '../core/errors/error.codes.js';
import type { AppEnv } from '../core/types/context.types.js';
import { generateRandomSecret } from '../utils/crypto.js';

export function apiSecurityHeadersMiddleware(): MiddlewareHandler<AppEnv> {
  const isProd = getEnv().NODE_ENV === 'production';

  const middleware = secureHeaders({
    xContentTypeOptions: 'nosniff',
    xFrameOptions: 'DENY',
    referrerPolicy: 'no-referrer',
    xDnsPrefetchControl: 'off',
    xDownloadOptions: 'noopen',
    xPermittedCrossDomainPolicies: 'none',
    crossOriginOpenerPolicy: 'same-origin',
    crossOriginResourcePolicy: 'same-site',
    strictTransportSecurity: isProd ? 'max-age=31536000; includeSubDomains' : false,
    permissionsPolicy: {
      camera: [],
      microphone: [],
      geolocation: [],
      payment: [],
      usb: [],
    },
    contentSecurityPolicy: API_CSP_DIRECTIVES,
    removePoweredBy: true,
  });

  return async (c, next) => {
    if (c.req.path === '/docs') {
      await next();
      return;
    }
    await middleware(c, next);
  };
}

export function docsSecurityHeadersMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const nonce = generateRandomSecret(16);
    c.set('cspNonce', nonce);
    await next();
    c.header('Content-Security-Policy', buildDocsCspHeader(nonce));
    c.header('X-Frame-Options', 'DENY');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
  };
}

export function corsMiddleware(): MiddlewareHandler<AppEnv> {
  return cors({
    origin: (origin) => {
      const allowedOrigins = getCorsAllowedOrigins();
      return allowedOrigins.includes(origin) ? origin : '';
    },
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: [
      'Content-Type',
      'Authorization',
      'X-Requested-With',
      'X-Request-Id',
      'X-CSRF-Token',
    ],
    exposeHeaders: [
      'X-Request-Id',
      'RateLimit-Limit',
      'RateLimit-Remaining',
      'RateLimit-Reset',
      'Retry-After',
    ],
    credentials: true,
    maxAge: 600,
  });
}

export function createBodyLimitMiddleware(
  maxSize = BODY_LIMITS.DEFAULT_BYTES,
): MiddlewareHandler<AppEnv> {
  return bodyLimit({
    maxSize,
    onError: () => {
      throw new AppError({
        statusCode: 413,
        code: ERROR_CODES.PAYLOAD_TOO_LARGE,
        message: `Request payload exceeds maximum allowed size of ${maxSize} bytes`,
      });
    },
  });
}

export function requestTimeoutMiddleware(
  durationMs = TIMEOUTS.REQUEST_MS,
): MiddlewareHandler<AppEnv> {
  return timeout(durationMs, () => new HTTPException(408, { message: 'Request timed out' }));
}
