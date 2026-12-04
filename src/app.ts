import { createRoute, z } from '@hono/zod-openapi';
import { Scalar } from '@scalar/hono-api-reference';
import { API_PREFIX, API_VERSION, APP_NAME, BODY_LIMITS, TIMEOUTS } from './config/constants.js';
import { getEnv } from './config/env.js';
import { ERROR_CODES } from './core/errors/error.codes.js';
import {
  ErrorResponseSchema,
  buildErrorPayload,
  createSuccessResponseSchema,
  sendSuccess,
} from './core/responses/api.response.js';
import type { AppEnv } from './core/types/context.types.js';
import { checkDatabaseReadiness } from './infrastructure/database/mongodb.js';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import { requestContextAndLoggerMiddleware } from './middleware/logger.middleware.js';
import { generalRateLimiter } from './middleware/rate-limit.middleware.js';
import {
  apiSecurityHeadersMiddleware,
  corsMiddleware,
  createBodyLimitMiddleware,
  docsSecurityHeadersMiddleware,
  requestTimeoutMiddleware,
} from './middleware/security.middleware.js';
import { createOpenAPIRouter } from './middleware/validation.middleware.js';
import { createApiRoutes } from './routes/index.js';
import type { V1RoutesOptions } from './routes/v1.routes.js';

export interface CreateAppOptions extends V1RoutesOptions {
  checkReadiness?: () => Promise<boolean>;
}

const HealthDataSchema = z
  .object({
    status: z.literal('ok'),
    uptimeSeconds: z.number().nonnegative(),
    timestamp: z.string().datetime(),
  })
  .openapi('HealthData');

const ReadyDataSchema = z
  .object({
    status: z.literal('ready'),
    database: z.literal('connected'),
    timestamp: z.string().datetime(),
  })
  .openapi('ReadyData');

const healthRoute = createRoute({
  method: 'get',
  path: '/health',
  tags: ['System'],
  summary: 'Application liveness probe',
  responses: {
    200: {
      description: 'Service is alive',
      content: {
        'application/json': {
          schema: createSuccessResponseSchema(HealthDataSchema, 'HealthResponse'),
        },
      },
    },
  },
});

const readyRoute = createRoute({
  method: 'get',
  path: '/ready',
  tags: ['System'],
  summary: 'Application readiness probe including database connectivity',
  responses: {
    200: {
      description: 'Service is ready to accept traffic',
      content: {
        'application/json': {
          schema: createSuccessResponseSchema(ReadyDataSchema, 'ReadyResponse'),
        },
      },
    },
    503: {
      description: 'Service unavailable (database not ready)',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
  },
});

export function createApp(options?: CreateAppOptions) {
  const app = createOpenAPIRouter();
  const env = getEnv();
  const checkReadiness = options?.checkReadiness ?? checkDatabaseReadiness;

  app.onError(errorHandler);
  app.notFound(notFoundHandler);

  // 1. Request ID, client IP extraction, and structured access logging
  app.use('*', requestContextAndLoggerMiddleware());

  // 2. Security headers (strict API CSP everywhere except interactive Scalar docs)
  const apiHeaders = apiSecurityHeadersMiddleware();
  const docsHeaders = docsSecurityHeadersMiddleware();
  app.use('*', async (c, next) => {
    if (c.req.path === '/docs') {
      return docsHeaders(c, next);
    }
    return apiHeaders(c, next);
  });

  // 3. CORS allowlist
  app.use(`${API_PREFIX}/*`, corsMiddleware());

  // 4. Rate limiting, request body bounds, and execution timeouts on API routes
  app.use(`${API_PREFIX}/*`, generalRateLimiter);
  app.use(`${API_PREFIX}/*`, createBodyLimitMiddleware(BODY_LIMITS.DEFAULT_BYTES));
  app.use(`${API_PREFIX}/*`, requestTimeoutMiddleware(TIMEOUTS.REQUEST_MS));

  // 5. Health & readiness endpoints
  app.openapi(healthRoute, (c) =>
    sendSuccess(
      c,
      {
        status: 'ok' as const,
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
      },
      'Service is healthy',
      200,
    ),
  );

  app.openapi(readyRoute, async (c) => {
    const isReady = await checkReadiness();
    if (!isReady) {
      return c.json(
        buildErrorPayload({
          message: 'Service is not ready to accept database-backed requests',
          code: ERROR_CODES.DATABASE_UNAVAILABLE,
          requestId: c.get('requestId') ?? 'unknown',
        }),
        503,
      );
    }

    return sendSuccess(
      c,
      {
        status: 'ready' as const,
        database: 'connected' as const,
        timestamp: new Date().toISOString(),
      },
      'Service is ready',
      200,
    );
  });

  // 6. Versioned REST API routes
  app.route(
    API_PREFIX,
    createApiRoutes({
      ...(options?.validateActiveFamily
        ? { validateActiveFamily: options.validateActiveFamily }
        : {}),
      ...(options?.userRepository ? { userRepository: options.userRepository } : {}),
      ...(options?.sessionRepository ? { sessionRepository: options.sessionRepository } : {}),
    }),
  );

  // 7. OpenAPI spec and Scalar API reference (gated by API_DOCS_ENABLED)
  if (env.API_DOCS_ENABLED) {
    app.openAPIRegistry.registerComponent('securitySchemes', 'BearerAuth', {
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      description: 'Short-lived JWT access token passed via Authorization: Bearer <token>',
    });

    app.doc31('/openapi.json', {
      openapi: '3.1.0',
      info: {
        title: APP_NAME,
        version: API_VERSION,
        description:
          'Lightweight, five-layered REST API foundation and authentication service for AI Voice Interviewer.',
      },
    });

    app.get(
      '/docs',
      Scalar<AppEnv>((c) => {
        const nonce = c.get('cspNonce');
        return {
          url: '/openapi.json',
          pageTitle: `${APP_NAME} Reference`,
          theme: 'saturn',
          ...(nonce ? { nonce } : {}),
        };
      }),
    );
  }

  return app;
}
