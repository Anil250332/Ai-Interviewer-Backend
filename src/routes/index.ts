import { createOpenAPIRouter } from '../middleware/validation.middleware.js';
import { createV1Routes, type V1RoutesOptions } from './v1.routes.js';

export function createApiRoutes(options?: V1RoutesOptions) {
  const apiRouter = createOpenAPIRouter();
  apiRouter.route('/v1', createV1Routes(options));
  return apiRouter;
}
