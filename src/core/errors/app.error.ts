import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { ERROR_CODES, type ErrorCode } from './error.codes.js';

export interface ErrorDetail {
  field?: string;
  message: string;
}

export class AppError extends Error {
  public readonly statusCode: ContentfulStatusCode;
  public readonly code: ErrorCode;
  public readonly isOperational: boolean;
  public readonly errors?: ErrorDetail[];

  constructor(options: {
    statusCode: ContentfulStatusCode;
    code: ErrorCode;
    message: string;
    errors?: ErrorDetail[];
    isOperational?: boolean;
    cause?: unknown;
  }) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'AppError';
    this.statusCode = options.statusCode;
    this.code = options.code;
    this.isOperational = options.isOperational ?? true;
    if (options.errors !== undefined) {
      this.errors = options.errors;
    }
  }

  static badRequest(
    message: string,
    code: ErrorCode = ERROR_CODES.BAD_REQUEST,
    errors?: ErrorDetail[],
  ): AppError {
    return new AppError({
      statusCode: 400,
      code,
      message,
      ...(errors !== undefined ? { errors } : {}),
    });
  }

  static validation(message = 'Validation failed', errors: ErrorDetail[] = []): AppError {
    return new AppError({
      statusCode: 400,
      code: ERROR_CODES.VALIDATION_ERROR,
      message,
      errors,
    });
  }

  static unauthorized(
    message = 'Authentication required',
    code: ErrorCode = ERROR_CODES.UNAUTHORIZED,
  ): AppError {
    return new AppError({
      statusCode: 401,
      code,
      message,
    });
  }

  static forbidden(
    message = 'You do not have permission to perform this action',
    code: ErrorCode = ERROR_CODES.FORBIDDEN,
  ): AppError {
    return new AppError({
      statusCode: 403,
      code,
      message,
    });
  }

  static notFound(message = 'Resource not found'): AppError {
    return new AppError({
      statusCode: 404,
      code: ERROR_CODES.NOT_FOUND,
      message,
    });
  }

  static conflict(
    message = 'Resource conflict',
    code: ErrorCode = ERROR_CODES.CONFLICT,
  ): AppError {
    return new AppError({
      statusCode: 409,
      code,
      message,
    });
  }

  static tooManyRequests(message = 'Too many requests, please try again later.'): AppError {
    return new AppError({
      statusCode: 429,
      code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
      message,
    });
  }

  static serviceUnavailable(
    message = 'Service temporarily unavailable',
    code: ErrorCode = ERROR_CODES.DATABASE_UNAVAILABLE,
  ): AppError {
    return new AppError({
      statusCode: 503,
      code,
      message,
    });
  }

  static internal(message = 'An unexpected error occurred', cause?: unknown): AppError {
    return new AppError({
      statusCode: 500,
      code: ERROR_CODES.INTERNAL_SERVER_ERROR,
      message,
      isOperational: false,
      ...(cause !== undefined ? { cause } : {}),
    });
  }
}
