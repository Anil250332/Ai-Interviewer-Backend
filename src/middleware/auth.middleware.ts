import type { MiddlewareHandler } from 'hono';
import { AppError } from '../core/errors/app.error.js';
import { ERROR_CODES } from '../core/errors/error.codes.js';
import type { AppEnv } from '../core/types/context.types.js';
import { revokedTokenFamilyCache } from '../infrastructure/cache/rate-limit-store.js';
import { verifyAccessToken } from '../utils/jwt.js';

export type SessionFamilyValidator = (userId: string, tokenFamilyId: string) => Promise<boolean>;

export interface AuthMiddlewareOptions {
  validateActiveFamily?: SessionFamilyValidator;
}

export function createAuthMiddleware(options?: AuthMiddlewareOptions): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const authHeader = c.req.header('authorization');
    if (!authHeader) {
      throw AppError.unauthorized('Authorization header is required', ERROR_CODES.UNAUTHORIZED);
    }

    const parts = authHeader.trim().split(/\s+/);
    if (parts.length !== 2 || parts[0]?.toLowerCase() !== 'bearer' || !parts[1]) {
      throw AppError.unauthorized('Invalid authorization header format', ERROR_CODES.INVALID_TOKEN);
    }

    const token = parts[1];
    const claims = await verifyAccessToken(token);

    if (revokedTokenFamilyCache.isRevoked(claims.fid)) {
      throw AppError.unauthorized('Session has been revoked', ERROR_CODES.INVALID_TOKEN);
    }

    if (options?.validateActiveFamily) {
      const isActive = await options.validateActiveFamily(claims.sub, claims.fid);
      if (!isActive) {
        revokedTokenFamilyCache.markRevoked(claims.fid);
        throw AppError.unauthorized('Session is no longer active', ERROR_CODES.INVALID_TOKEN);
      }
    }

    c.set('user', {
      id: claims.sub,
      role: claims.role,
      tokenFamilyId: claims.fid,
      tokenId: claims.jti,
    });

    await next();
  };
}
