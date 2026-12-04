import type { ErrorHandler, NotFoundHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { ZodError } from 'zod';
import { getEnv } from '../config/env.js';
import { AppError } from '../core/errors/app.error.js';
import { ERROR_CODES } from '../core/errors/error.codes.js';
import { getLogger } from '../core/logger/logger.js';
import { buildErrorPayload } from '../core/responses/api.response.js';
import type { AppEnv } from '../core/types/context.types.js';
import { formatZodIssues } from './validation.middleware.js';

interface MongoDuplicateKeyError extends Error {
  code?: number;
  keyPattern?: Record<string, unknown>;
}

function isMongoConnectivityError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  const names = new Set([
    'MongooseServerSelectionError',
    'MongoServerSelectionError',
    'MongoNetworkError',
    'MongoNetworkTimeoutError',
    'MongoNotConnectedError',
    'MongooseError',
  ]);
  return names.has(err.name) && err.message.toLowerCase().includes('connect');
}

function isMongoDuplicateKeyError(err: unknown): err is MongoDuplicateKeyError {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  );
}

export const errorHandler: ErrorHandler<AppEnv> = (err, c) => {
  const requestId = c.get('requestId') ?? 'unknown';
  const logger = getLogger();
  const isProd = getEnv().NODE_ENV === 'production';

  if (err instanceof AppError) {
    if (!err.isOperational) {
      logger.error(
        { requestId, err: { name: err.name, message: err.message } },
        'Non-operational AppError',
      );
    }
    return c.json(
      buildErrorPayload({
        message: err.message,
        code: err.code,
        requestId,
        ...(err.errors ? { errors: err.errors } : {}),
      }),
      err.statusCode,
    );
  }

  if (err instanceof ZodError) {
    return c.json(
      buildErrorPayload({
        message: 'Validation failed',
        code: ERROR_CODES.VALIDATION_ERROR,
        errors: formatZodIssues(err),
        requestId,
      }),
      400,
    );
  }

  if (err instanceof HTTPException) {
    const status = err.status;
    if (status === 400) {
      const isMalformedJson =
        err.message.toLowerCase().includes('malformed json') || err.cause instanceof SyntaxError;
      return c.json(
        buildErrorPayload({
          message: isMalformedJson
            ? 'Malformed JSON in request body'
            : err.message || 'Bad request',
          code: isMalformedJson ? ERROR_CODES.MALFORMED_JSON : ERROR_CODES.BAD_REQUEST,
          requestId,
        }),
        400,
      );
    }
    if (status === 408) {
      return c.json(
        buildErrorPayload({
          message: 'Request timed out',
          code: ERROR_CODES.REQUEST_TIMEOUT,
          requestId,
        }),
        408,
      );
    }
    if (status === 413) {
      return c.json(
        buildErrorPayload({
          message: 'Request payload too large',
          code: ERROR_CODES.PAYLOAD_TOO_LARGE,
          requestId,
        }),
        413,
      );
    }
    return c.json(
      buildErrorPayload({
        message: err.message || 'Request failed',
        code: ERROR_CODES.BAD_REQUEST,
        requestId,
      }),
      status,
    );
  }

  if (err instanceof SyntaxError) {
    return c.json(
      buildErrorPayload({
        message: 'Malformed JSON in request body',
        code: ERROR_CODES.MALFORMED_JSON,
        requestId,
      }),
      400,
    );
  }

  if (isMongoDuplicateKeyError(err)) {
    const duplicateFields = err.keyPattern ? Object.keys(err.keyPattern) : [];
    const isEmail = duplicateFields.includes('email');
    return c.json(
      buildErrorPayload({
        message: isEmail ? 'An account with this email already exists' : 'Resource already exists',
        code: isEmail ? ERROR_CODES.EMAIL_ALREADY_EXISTS : ERROR_CODES.CONFLICT,
        requestId,
      }),
      409,
    );
  }

  if (err instanceof Error && err.name === 'CastError') {
    return c.json(
      buildErrorPayload({
        message: 'Invalid resource identifier format',
        code: ERROR_CODES.BAD_REQUEST,
        requestId,
      }),
      400,
    );
  }

  if (isMongoConnectivityError(err)) {
    logger.error(
      { requestId, err: { name: err.name, message: err.message } },
      'Database unavailable',
    );
    return c.json(
      buildErrorPayload({
        message: 'Database service temporarily unavailable',
        code: ERROR_CODES.DATABASE_UNAVAILABLE,
        requestId,
      }),
      503,
    );
  }

  logger.error(
    {
      requestId,
      err:
        err instanceof Error
          ? { name: err.name, message: isProd ? 'Unhandled error' : err.message }
          : { message: 'Non-error thrown' },
    },
    'Unhandled server error',
  );

  return c.json(
    buildErrorPayload({
      message: 'An unexpected error occurred',
      code: ERROR_CODES.INTERNAL_SERVER_ERROR,
      requestId,
    }),
    500,
  );
};

export const notFoundHandler: NotFoundHandler<AppEnv> = (c) => {
  const requestId = c.get('requestId') ?? 'unknown';
  return c.json(
    buildErrorPayload({
      message: 'Requested endpoint does not exist',
      code: ERROR_CODES.NOT_FOUND,
      requestId,
    }),
    404,
  );
};
