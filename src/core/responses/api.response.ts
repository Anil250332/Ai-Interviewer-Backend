import { z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ErrorDetail } from '../errors/app.error.js';
import type { ErrorCode } from '../errors/error.codes.js';
import type { CursorPageMeta } from '../types/common.types.js';
import type { AppEnv } from '../types/context.types.js';

export interface SuccessApiResponse<T> {
  success: true;
  message: string;
  data: T;
}

export interface PaginatedApiResponse<T> {
  success: true;
  message: string;
  data: T[];
  meta: CursorPageMeta;
}

export interface ErrorApiResponse {
  success: false;
  message: string;
  code: ErrorCode;
  errors?: ErrorDetail[];
  requestId: string;
}

export function sendSuccess<T, S extends ContentfulStatusCode = 200>(
  c: Context<AppEnv>,
  data: T,
  message = 'Operation completed successfully',
  status: S = 200 as S,
) {
  const body: SuccessApiResponse<T> = {
    success: true,
    message,
    data,
  };
  return c.json(body, status);
}

export function sendPaginated<T>(
  c: Context<AppEnv>,
  data: T[],
  meta: CursorPageMeta,
  message = 'Records fetched successfully',
) {
  const body: PaginatedApiResponse<T> = {
    success: true,
    message,
    data,
    meta,
  };
  return c.json(body, 200);
}

export function buildErrorPayload(params: {
  message: string;
  code: ErrorCode;
  requestId: string;
  errors?: ErrorDetail[];
}): ErrorApiResponse {
  return {
    success: false,
    message: params.message,
    code: params.code,
    ...(params.errors && params.errors.length > 0 ? { errors: params.errors } : {}),
    requestId: params.requestId,
  };
}

export const ErrorDetailSchema = z.object({
  field: z.string().optional(),
  message: z.string(),
});

export const ErrorResponseSchema = z
  .object({
    success: z.literal(false),
    message: z.string(),
    code: z.string(),
    errors: z.array(ErrorDetailSchema).optional(),
    requestId: z.string(),
  })
  .openapi('ErrorResponse');

export const CursorPageMetaSchema = z.object({
  limit: z.number().int().positive(),
  hasNextPage: z.boolean(),
  nextCursor: z.string().nullable(),
});

export function createSuccessResponseSchema<T extends z.ZodTypeAny>(dataSchema: T, name?: string) {
  const schema = z.object({
    success: z.literal(true),
    message: z.string(),
    data: dataSchema,
  });
  return name ? schema.openapi(name) : schema;
}
