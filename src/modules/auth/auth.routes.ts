import { createRoute } from '@hono/zod-openapi';
import { BODY_LIMITS } from '../../config/constants.js';
import { ErrorResponseSchema } from '../../core/responses/api.response.js';
import type { AuthMiddlewareOptions } from '../../middleware/auth.middleware.js';
import { createAuthMiddleware } from '../../middleware/auth.middleware.js';
import {
  cookieCsrfProtectionMiddleware,
  verifyOriginMiddleware,
} from '../../middleware/csrf.middleware.js';
import {
  loginAccountRateLimiter,
  loginIpRateLimiter,
  refreshRateLimiter,
  registerRateLimiter,
} from '../../middleware/rate-limit.middleware.js';
import { createBodyLimitMiddleware } from '../../middleware/security.middleware.js';
import {
  createOpenAPIRouter,
  requireJsonContentTypeMiddleware,
} from '../../middleware/validation.middleware.js';
import type { AuthController } from './auth.controller.js';
import {
  AuthResponseSchema,
  LoginRequestSchema,
  LogoutAllResponseSchema,
  LogoutResponseSchema,
  RefreshResponseSchema,
  RegisterRequestSchema,
  SessionsListQuerySchema,
  SessionsListResponseSchema,
} from './auth.schema.js';

const registerRoute = createRoute({
  method: 'post',
  path: '/register',
  tags: ['Authentication'],
  summary: 'Register a new user account',
  middleware: [
    verifyOriginMiddleware(),
    registerRateLimiter,
    createBodyLimitMiddleware(BODY_LIMITS.AUTH_BYTES),
    requireJsonContentTypeMiddleware(),
  ] as const,
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: RegisterRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'User registered and initial session created',
      content: {
        'application/json': {
          schema: AuthResponseSchema,
        },
      },
    },
    400: {
      description: 'Validation failed or malformed JSON',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
    403: {
      description: 'Untrusted origin rejected',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
    409: {
      description: 'Email already registered',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
    413: {
      description: 'Payload too large',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
    429: {
      description: 'Rate limit exceeded',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
  },
});

const loginRoute = createRoute({
  method: 'post',
  path: '/login',
  tags: ['Authentication'],
  summary: 'Authenticate user and issue access & refresh tokens',
  middleware: [
    verifyOriginMiddleware(),
    loginIpRateLimiter,
    loginAccountRateLimiter,
    createBodyLimitMiddleware(BODY_LIMITS.AUTH_BYTES),
    requireJsonContentTypeMiddleware(),
  ] as const,
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: LoginRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Authentication successful',
      content: {
        'application/json': {
          schema: AuthResponseSchema,
        },
      },
    },
    400: {
      description: 'Validation failed or malformed JSON',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
    401: {
      description: 'Invalid credentials',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
    403: {
      description: 'Untrusted origin rejected',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
    429: {
      description: 'Rate limit exceeded',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
  },
});

const refreshRoute = createRoute({
  method: 'post',
  path: '/refresh',
  tags: ['Authentication'],
  summary: 'Rotate refresh token cookie and issue new access token',
  middleware: [
    cookieCsrfProtectionMiddleware(),
    refreshRateLimiter,
    createBodyLimitMiddleware(BODY_LIMITS.AUTH_BYTES),
  ] as const,
  responses: {
    200: {
      description: 'Tokens rotated successfully',
      content: {
        'application/json': {
          schema: RefreshResponseSchema,
        },
      },
    },
    401: {
      description: 'Invalid, expired, or reused refresh token',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
    403: {
      description: 'CSRF or origin verification failed',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
    429: {
      description: 'Rate limit exceeded',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
  },
});

const logoutRoute = createRoute({
  method: 'post',
  path: '/logout',
  tags: ['Authentication'],
  summary: 'Revoke current session and clear authentication cookies',
  middleware: [
    cookieCsrfProtectionMiddleware(),
    createBodyLimitMiddleware(BODY_LIMITS.AUTH_BYTES),
  ] as const,
  responses: {
    200: {
      description: 'Current session revoked',
      content: {
        'application/json': {
          schema: LogoutResponseSchema,
        },
      },
    },
    401: {
      description: 'No valid session or token provided',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
    403: {
      description: 'CSRF or origin verification failed',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
  },
});

const logoutAllRoute = createRoute({
  method: 'post',
  path: '/logout-all',
  tags: ['Authentication'],
  summary: 'Revoke all active sessions for the authenticated user',
  security: [{ BearerAuth: [] }],
  middleware: [
    verifyOriginMiddleware(),
    createBodyLimitMiddleware(BODY_LIMITS.AUTH_BYTES),
  ] as const,
  responses: {
    200: {
      description: 'All user sessions revoked',
      content: {
        'application/json': {
          schema: LogoutAllResponseSchema,
        },
      },
    },
    401: {
      description: 'Authentication required',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
    403: {
      description: 'Untrusted origin rejected',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
  },
});

const listSessionsRoute = createRoute({
  method: 'get',
  path: '/sessions',
  tags: ['Authentication'],
  summary: 'List active sessions for the authenticated user',
  security: [{ BearerAuth: [] }],
  request: {
    query: SessionsListQuerySchema,
  },
  responses: {
    200: {
      description: 'Paginated active sessions',
      content: {
        'application/json': {
          schema: SessionsListResponseSchema,
        },
      },
    },
    400: {
      description: 'Invalid pagination parameters',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
    401: {
      description: 'Authentication required',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
  },
});

export function createAuthRoutes(
  authController: AuthController,
  authOptions?: AuthMiddlewareOptions,
) {
  const router = createOpenAPIRouter();
  const requireAuth = createAuthMiddleware(authOptions);

  router.use('/logout-all', requireAuth);
  router.use('/sessions', requireAuth);

  router.openapi(registerRoute, (c) => authController.register(c, c.req.valid('json')));
  router.openapi(loginRoute, (c) => authController.login(c, c.req.valid('json')));
  router.openapi(refreshRoute, (c) => authController.refresh(c));
  router.openapi(logoutRoute, (c) => authController.logout(c));
  router.openapi(logoutAllRoute, (c) => authController.logoutAll(c));
  router.openapi(listSessionsRoute, (c) => authController.listSessions(c, c.req.valid('query')));

  return router;
}
