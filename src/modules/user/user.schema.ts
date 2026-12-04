import { z } from '@hono/zod-openapi';
import { USER_CONSTRAINTS, USER_ROLES } from '../../config/constants.js';
import { createSuccessResponseSchema } from '../../core/responses/api.response.js';

export const PublicUserSchema = z
  .object({
    id: z.string().openapi({ example: '66f1b8c2a9d1e0f123456789' }),
    name: z.string().openapi({ example: 'Avery Chen' }),
    email: z.string().email().openapi({ example: 'avery.chen@example.com' }),
    role: z.enum(USER_ROLES).openapi({ example: 'user' }),
    isActive: z.boolean().openapi({ example: true }),
    createdAt: z.string().datetime().openapi({ example: '2026-01-01T12:00:00.000Z' }),
    updatedAt: z.string().datetime().openapi({ example: '2026-01-01T12:00:00.000Z' }),
  })
  .openapi('PublicUser');

export const UpdateMeRequestSchema = z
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
  })
  .openapi('UpdateMeRequest');

export const UserProfileResponseSchema = createSuccessResponseSchema(
  PublicUserSchema,
  'UserProfileResponse',
);
