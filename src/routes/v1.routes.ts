import { createRoute, z } from '@hono/zod-openapi';
import { API_VERSION, APP_NAME } from '../config/constants.js';
import { createSuccessResponseSchema, sendSuccess } from '../core/responses/api.response.js';
import type { SessionFamilyValidator } from '../middleware/auth.middleware.js';
import { createOpenAPIRouter } from '../middleware/validation.middleware.js';
import { AuthController } from '../modules/auth/auth.controller.js';
import { AuthRepository } from '../modules/auth/auth.repository.js';
import { createAuthRoutes } from '../modules/auth/auth.routes.js';
import { AuthService } from '../modules/auth/auth.service.js';
import { SessionRepository } from '../modules/session/session.repository.js';
import { UserController } from '../modules/user/user.controller.js';
import { UserRepository } from '../modules/user/user.repository.js';
import { createUserRoutes } from '../modules/user/user.routes.js';
import { UserService } from '../modules/user/user.service.js';

export interface V1RoutesOptions {
  validateActiveFamily?: SessionFamilyValidator;
  userRepository?: UserRepository;
  sessionRepository?: SessionRepository;
}

const V1InfoDataSchema = z
  .object({
    name: z.string(),
    version: z.string(),
    apiVersion: z.literal('v1'),
    status: z.literal('active'),
  })
  .openapi('V1InfoData');

const V1InfoResponseSchema = createSuccessResponseSchema(V1InfoDataSchema, 'V1InfoResponse');

const v1InfoRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['System'],
  summary: 'API v1 metadata',
  responses: {
    200: {
      description: 'API v1 information',
      content: {
        'application/json': {
          schema: V1InfoResponseSchema,
        },
      },
    },
  },
});

export function createV1Routes(options?: V1RoutesOptions) {
  const router = createOpenAPIRouter();

  const userRepository = options?.userRepository ?? new UserRepository();
  const sessionRepository = options?.sessionRepository ?? new SessionRepository();
  const authRepository = new AuthRepository(userRepository, sessionRepository);

  const userService = new UserService(userRepository);
  const authService = new AuthService(authRepository);

  const userController = new UserController(userService);
  const authController = new AuthController(authService);

  const validateActiveFamily: SessionFamilyValidator =
    options?.validateActiveFamily ??
    ((userId, tokenFamilyId) => sessionRepository.hasActiveFamily(userId, tokenFamilyId));

  router.openapi(v1InfoRoute, (c) =>
    sendSuccess(
      c,
      {
        name: APP_NAME,
        version: API_VERSION,
        apiVersion: 'v1' as const,
        status: 'active' as const,
      },
      'API v1 is operational',
      200,
    ),
  );

  router.route('/auth', createAuthRoutes(authController, { validateActiveFamily }));
  router.route('/users', createUserRoutes(userController, { validateActiveFamily }));

  return router;
}
