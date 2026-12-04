import type { MiddlewareHandler } from 'hono';
import type { UserRole } from '../config/constants.js';
import { AppError } from '../core/errors/app.error.js';
import type { AppEnv } from '../core/types/context.types.js';

export function requireRoles(...allowedRoles: UserRole[]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) {
      throw AppError.unauthorized('Authentication required');
    }

    if (!allowedRoles.includes(user.role)) {
      throw AppError.forbidden('Insufficient permissions to access this resource');
    }

    await next();
  };
}

export function requireAdmin(): MiddlewareHandler<AppEnv> {
  return requireRoles('admin');
}
