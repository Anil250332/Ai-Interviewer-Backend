import { createRoute } from '@hono/zod-openapi';
import { BODY_LIMITS } from '../../config/constants.js';
import { ErrorResponseSchema } from '../../core/responses/api.response.js';
import type { AuthMiddlewareOptions } from '../../middleware/auth.middleware.js';
import { createAuthMiddleware } from '../../middleware/auth.middleware.js';
import { verifyOriginMiddleware } from '../../middleware/csrf.middleware.js';
import { createBodyLimitMiddleware } from '../../middleware/security.middleware.js';
import {
  createOpenAPIRouter,
  requireJsonContentTypeMiddleware,
} from '../../middleware/validation.middleware.js';
import type { UserController } from './user.controller.js';
import { UpdateMeRequestSchema, UserProfileResponseSchema } from './user.schema.js';

const getMeRoute = createRoute({
  method: 'get',
  path: '/me',
  tags: ['Users'],
  summary: 'Get authenticated user profile',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Authenticated user profile',
      content: {
        'application/json': {
          schema: UserProfileResponseSchema,
        },
      },
    },
    401: {
      description: 'Authentication required or invalid token',
      content: {
        'application/json': {
          schema: ErrorResponseSchema,
        },
      },
    },
    404: {
      description: 'User account not found',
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

const updateMeRoute = createRoute({
  method: 'patch',
  path: '/me',
  tags: ['Users'],
  summary: 'Update authenticated user profile',
  security: [{ BearerAuth: [] }],
  middleware: [
    verifyOriginMiddleware(),
    createBodyLimitMiddleware(BODY_LIMITS.AUTH_BYTES),
    requireJsonContentTypeMiddleware(),
  ] as const,
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: UpdateMeRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Updated user profile',
      content: {
        'application/json': {
          schema: UserProfileResponseSchema,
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

export function createUserRoutes(
  userController: UserController,
  authOptions?: AuthMiddlewareOptions,
) {
  const router = createOpenAPIRouter();
  const authMiddleware = createAuthMiddleware(authOptions);

  router.use('/me', authMiddleware);

  router.openapi(getMeRoute, (c) => userController.getMe(c));
  router.openapi(updateMeRoute, (c) => {
    const body = c.req.valid('json');
    return userController.updateMe(c, body);
  });

  return router;
}
