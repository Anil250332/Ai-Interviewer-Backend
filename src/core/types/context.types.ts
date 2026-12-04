import type { HttpBindings } from '@hono/node-server';
import type { RateLimitInfo } from 'hono-rate-limiter';
import type { AuthenticatedUser } from './common.types.js';

export interface AppVariables {
  requestId: string;
  clientIp: string;
  user?: AuthenticatedUser;
  cspNonce?: string;
  rateLimit?: RateLimitInfo;
}

export interface AppEnv {
  Bindings: Partial<HttpBindings>;
  Variables: AppVariables;
}
