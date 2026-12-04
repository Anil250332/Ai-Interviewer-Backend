import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError } from '../../src/core/errors/app.error.js';
import { ERROR_CODES } from '../../src/core/errors/error.codes.js';
import {
  buildErrorPayload,
  sendPaginated,
  sendSuccess,
} from '../../src/core/responses/api.response.js';
import type { AppEnv } from '../../src/core/types/context.types.js';
import { errorHandler, notFoundHandler } from '../../src/middleware/error.middleware.js';
import {
  buildCursorPageMeta,
  decodeCursor,
  encodeCursor,
  normalizePageLimit,
} from '../../src/utils/pagination.js';

describe('Response helpers, pagination, and centralized error handling', () => {
  it('encodes and decodes opaque pagination cursors and computes cursor metadata', () => {
    const now = new Date('2026-01-01T12:00:00.000Z');
    const id = '66f1b8c2a9d1e0f123456789';
    const cursor = encodeCursor(now, id);
    const decoded = decodeCursor(cursor);

    expect(decoded.createdAt.toISOString()).toBe(now.toISOString());
    expect(decoded.id).toBe(id);

    expect(() => decodeCursor('not-valid-base64-json')).toThrow();
    expect(normalizePageLimit(undefined)).toBe(20);
    expect(normalizePageLimit(500)).toBe(100);
    expect(normalizePageLimit(0)).toBe(1);

    const page = buildCursorPageMeta(
      [
        { id: '66f1b8c2a9d1e0f123456789', createdAt: now },
        { id: '66f1b8c2a9d1e0f123456790', createdAt: now },
        { id: '66f1b8c2a9d1e0f123456791', createdAt: now },
      ],
      2,
      (item) => item,
    );
    expect(page.items).toHaveLength(2);
    expect(page.meta.hasNextPage).toBe(true);
    expect(page.meta.nextCursor).toBeTypeOf('string');
  });

  it('formats standardized success, paginated, and error payloads', async () => {
    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.set('requestId', 'req-12345678');
      c.set('clientIp', '127.0.0.1');
      await next();
    });
    app.onError(errorHandler);
    app.notFound(notFoundHandler);

    app.get('/ok', (c) => sendSuccess(c, { hello: 'world' }, 'OK', 200));
    app.get('/paged', (c) =>
      sendPaginated(c, [{ a: 1 }], { limit: 20, hasNextPage: false, nextCursor: null }),
    );
    app.get('/app-error', () => {
      throw AppError.conflict('Already exists', ERROR_CODES.EMAIL_ALREADY_EXISTS);
    });
    app.get('/zod-error', () => {
      z.object({ email: z.string().email() }).parse({ email: 'bad' });
      return new Response('never');
    });
    app.get('/mongo-dup', () => {
      const err = Object.assign(new Error('E11000 duplicate key'), {
        code: 11000,
        keyPattern: { email: 1 },
      });
      throw err;
    });
    app.get('/cast-error', () => {
      const err = new Error('Cast to ObjectId failed');
      err.name = 'CastError';
      throw err;
    });
    app.get('/db-down', () => {
      const err = new Error('connect ECONNREFUSED');
      err.name = 'MongooseServerSelectionError';
      throw err;
    });
    app.get('/malformed', () => {
      throw new HTTPException(400, { message: 'Malformed JSON in request body' });
    });
    app.get('/unknown', () => {
      throw new Error('mongodb+srv://supersecret:password@cluster.internal/prod');
    });

    const okRes = await app.request('/ok');
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ success: true, message: 'OK', data: { hello: 'world' } });

    const pagedRes = await app.request('/paged');
    expect(pagedRes.status).toBe(200);
    expect(await pagedRes.json()).toEqual({
      success: true,
      message: 'Records fetched successfully',
      data: [{ a: 1 }],
      meta: { limit: 20, hasNextPage: false, nextCursor: null },
    });

    const dupRes = await app.request('/mongo-dup');
    expect(dupRes.status).toBe(409);
    expect(await dupRes.json()).toMatchObject({
      success: false,
      code: ERROR_CODES.EMAIL_ALREADY_EXISTS,
      requestId: 'req-12345678',
    });

    const zodRes = await app.request('/zod-error');
    expect(zodRes.status).toBe(400);
    const zodJson = (await zodRes.json()) as {
      success: boolean;
      code: string;
      errors?: Array<{ field?: string; message: string }>;
    };
    expect(zodJson.success).toBe(false);
    expect(zodJson.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    expect(zodJson.errors?.[0]?.field).toBe('email');
    expect(zodJson.errors?.[0]?.message).toBeTypeOf('string');

    const castRes = await app.request('/cast-error');
    expect(castRes.status).toBe(400);

    const dbDownRes = await app.request('/db-down');
    expect(dbDownRes.status).toBe(503);
    expect(await dbDownRes.json()).toMatchObject({ code: ERROR_CODES.DATABASE_UNAVAILABLE });

    const malformedRes = await app.request('/malformed');
    expect(malformedRes.status).toBe(400);
    expect(await malformedRes.json()).toMatchObject({ code: ERROR_CODES.MALFORMED_JSON });

    const unknownRes = await app.request('/unknown');
    expect(unknownRes.status).toBe(500);
    const unknownBody = JSON.stringify(await unknownRes.json());
    expect(unknownBody).not.toContain('supersecret');
    expect(unknownBody).not.toContain('mongodb+srv');

    const notFoundRes = await app.request('/missing');
    expect(notFoundRes.status).toBe(404);

    const errPayload = buildErrorPayload({
      message: 'Err',
      code: ERROR_CODES.BAD_REQUEST,
      requestId: 'r1',
    });
    expect(errPayload.errors).toBeUndefined();
  });
});
