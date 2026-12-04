import { z } from '@hono/zod-openapi';
import { PAGINATION, PASSWORD_RULES, USER_CONSTRAINTS } from '../../config/constants.js';
import {
  CursorPageMetaSchema,
  createSuccessResponseSchema,
} from '../../core/responses/api.response.js';
import { PublicUserSchema } from '../user/user.schema.js';

const normalizedEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Invalid email address')
  .max(
    USER_CONSTRAINTS.EMAIL_MAX_LENGTH,
    `Email must be at most ${USER_CONSTRAINTS.EMAIL_MAX_LENGTH} characters`,
  );

const passwordSchema = z
  .string()
  .min(
    PASSWORD_RULES.MIN_LENGTH,
    `Password must be at least ${PASSWORD_RULES.MIN_LENGTH} characters`,
  )
  .max(
    PASSWORD_RULES.MAX_LENGTH,
    `Password must be at most ${PASSWORD_RULES.MAX_LENGTH} characters`,
  )
  .refine((val) => /[a-z]/.test(val), 'Password must include a lowercase letter')
  .refine((val) => /[A-Z]/.test(val), 'Password must include an uppercase letter')
  .refine((val) => /\d/.test(val), 'Password must include a number');

export const RegisterRequestSchema = z
  .strictObject({
    name: z
      .string()
      .trim()
      .min(
        USER_CONSTRAINTS.NAME_MIN_LENGTH,
        `Name must be at least ${USER_CONSTRAINTS.NAME_MIN_LENGTH} characters`,
      )
      .max(
        USER_CONSTRAINTS.NAME_MAX_LENGTH,
        `Name must be at most ${USER_CONSTRAINTS.NAME_MAX_LENGTH} characters`,
      )
      .openapi({ example: 'Avery Chen' }),
    email: normalizedEmailSchema.openapi({ example: 'avery.chen@example.com' }),
    password: passwordSchema.openapi({ example: 'StrongPass123!' }),
  })
  .openapi('RegisterRequest');

export const LoginRequestSchema = z
  .strictObject({
    email: normalizedEmailSchema.openapi({ example: 'avery.chen@example.com' }),
    password: z
      .string()
      .min(1, 'Password is required')
      .max(
        PASSWORD_RULES.MAX_LENGTH,
        `Password must be at most ${PASSWORD_RULES.MAX_LENGTH} characters`,
      )
      .openapi({ example: 'StrongPass123!' }),
  })
  .openapi('LoginRequest');

export const AuthDataSchema = z
  .object({
    user: PublicUserSchema,
    accessToken: z.string().openapi({ example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' }),
    tokenType: z.literal('Bearer'),
    expiresIn: z.number().int().positive().openapi({ example: 900 }),
    csrfToken: z.string().openapi({ example: 'csrf_token_for_cookie_requests' }),
  })
  .openapi('AuthData');

export const RefreshDataSchema = z
  .object({
    accessToken: z.string().openapi({ example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' }),
    tokenType: z.literal('Bearer'),
    expiresIn: z.number().int().positive().openapi({ example: 900 }),
    csrfToken: z.string().openapi({ example: 'csrf_token_for_cookie_requests' }),
  })
  .openapi('RefreshData');

export const LogoutDataSchema = z
  .object({
    loggedOut: z.literal(true),
  })
  .openapi('LogoutData');

export const LogoutAllDataSchema = z
  .object({
    revokedSessions: z.number().int().nonnegative().openapi({ example: 2 }),
  })
  .openapi('LogoutAllData');

export const SessionItemSchema = z
  .object({
    sessionId: z.string().openapi({ example: '4f8d2b6c-9d3a-47a2-8c1e-1d2e3f4a5b6c' }),
    expiresAt: z.string().datetime().openapi({ example: '2026-01-08T12:00:00.000Z' }),
    createdAt: z.string().datetime().openapi({ example: '2026-01-01T12:00:00.000Z' }),
    updatedAt: z.string().datetime().openapi({ example: '2026-01-01T12:00:00.000Z' }),
    isCurrent: z.boolean().openapi({ example: true }),
  })
  .openapi('SessionItem');

export const SessionsListQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION.MAX_LIMIT)
    .optional()
    .openapi({ example: 20 }),
  cursor: z.string().trim().min(1).max(256).optional(),
});

export const AuthResponseSchema = createSuccessResponseSchema(AuthDataSchema, 'AuthResponse');
export const RefreshResponseSchema = createSuccessResponseSchema(
  RefreshDataSchema,
  'RefreshResponse',
);
export const LogoutResponseSchema = createSuccessResponseSchema(LogoutDataSchema, 'LogoutResponse');
export const LogoutAllResponseSchema = createSuccessResponseSchema(
  LogoutAllDataSchema,
  'LogoutAllResponse',
);

export const SessionsListResponseSchema = z
  .object({
    success: z.literal(true),
    message: z.string(),
    data: z.array(SessionItemSchema),
    meta: CursorPageMetaSchema,
  })
  .openapi('SessionsListResponse');
