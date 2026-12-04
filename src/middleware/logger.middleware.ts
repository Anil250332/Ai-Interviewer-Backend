import { randomUUID } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { getLogger } from '../core/logger/logger.js';
import type { AppEnv } from '../core/types/context.types.js';
import { extractClientIp } from '../utils/client-ip.js';

const SAFE_REQUEST_ID_REGEX = /^[a-zA-Z0-9_-]{8,64}$/;

export function requestContextAndLoggerMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const incomingId = c.req.header('x-request-id');
    const requestId =
      incomingId && SAFE_REQUEST_ID_REGEX.test(incomingId) ? incomingId : randomUUID();

    c.set('requestId', requestId);
    c.set('clientIp', extractClientIp(c));
    c.header('X-Request-Id', requestId);

    const start = performance.now();
    await next();
    const durationMs = Math.round((performance.now() - start) * 100) / 100;

    const status = c.res.status;
    const path = c.req.path;
    const logPayload = {
      requestId,
      method: c.req.method,
      path,
      status,
      durationMs,
      clientIp: c.get('clientIp'),
      userId: c.get('user')?.id,
    };

    const logger = getLogger();
    if (status >= 500) {
      logger.error(logPayload, 'HTTP request failed');
    } else if (status >= 400) {
      logger.warn(logPayload, 'HTTP request rejected');
    } else if (path === '/health' || path === '/ready') {
      logger.debug(logPayload, 'Health probe completed');
    } else {
      logger.info(logPayload, 'HTTP request completed');
    }
  };
}
