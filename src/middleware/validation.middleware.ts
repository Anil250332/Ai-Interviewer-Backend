import { OpenAPIHono, type Hook } from '@hono/zod-openapi';
import type { MiddlewareHandler } from 'hono';
import type { ZodError } from 'zod';
import type { ErrorDetail } from '../core/errors/app.error.js';
import { AppError } from '../core/errors/app.error.js';
import { ERROR_CODES } from '../core/errors/error.codes.js';
import { buildErrorPayload } from '../core/responses/api.response.js';
import type { AppEnv } from '../core/types/context.types.js';

export function formatZodIssues(error: ZodError): ErrorDetail[] {
  return error.issues.map((issue) => {
    const field = issue.path.length > 0 ? issue.path.join('.') : undefined;
    return {
      ...(field ? { field } : {}),
      message: issue.message,
    };
  });
}

export const openApiDefaultHook: Hook<unknown, AppEnv, string, Response | void> = (result, c) => {
  if (!result.success) {
    const requestId = c.get('requestId') ?? 'unknown';
    return c.json(
      buildErrorPayload({
        message: 'Validation failed',
        code: ERROR_CODES.VALIDATION_ERROR,
        errors: formatZodIssues(result.error),
        requestId,
      }),
      400,
    );
  }
  return undefined;
};

export function createOpenAPIRouter(): OpenAPIHono<AppEnv> {
  return new OpenAPIHono<AppEnv>({
    defaultHook: openApiDefaultHook,
  });
}

export function requireJsonContentTypeMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
      const contentType = c.req.header('content-type')?.toLowerCase() ?? '';
      const contentLength = Number(c.req.header('content-length') ?? '0');
      if (contentLength > 0 && !contentType.includes('application/json')) {
        throw new AppError({
          statusCode: 415,
          code: ERROR_CODES.UNSUPPORTED_MEDIA_TYPE,
          message: 'Content-Type must be application/json',
        });
      }
      if (contentType && !contentType.includes('application/json')) {
        throw new AppError({
          statusCode: 415,
          code: ERROR_CODES.UNSUPPORTED_MEDIA_TYPE,
          message: 'Content-Type must be application/json',
        });
      }
    }
    await next();
  };
}
