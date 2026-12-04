export const APP_NAME = 'AI Voice Interviewer API';
export const API_VERSION = '1.0.0';
export const API_PREFIX = '/api';
export const API_V1_PREFIX = '/api/v1';

export const USER_ROLES = ['user', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const TOKEN_TYPES = {
  ACCESS: 'access',
  REFRESH: 'refresh',
} as const;
export type TokenType = (typeof TOKEN_TYPES)[keyof typeof TOKEN_TYPES];

export const COOKIE_NAMES = {
  REFRESH_TOKEN: 'refresh_token',
} as const;

export const PAGINATION = {
  DEFAULT_LIMIT: 20,
  MAX_LIMIT: 100,
} as const;

export const BODY_LIMITS = {
  DEFAULT_BYTES: 1024 * 1024, // 1 MiB
  AUTH_BYTES: 16 * 1024, // 16 KiB
} as const;

export const TIMEOUTS = {
  REQUEST_MS: 15_000,
  SHUTDOWN_MS: 10_000,
  EXTERNAL_API_MS: 5_000,
} as const;

export const PASSWORD_RULES = {
  MIN_LENGTH: 8,
  MAX_LENGTH: 128,
} as const;

export const USER_CONSTRAINTS = {
  NAME_MIN_LENGTH: 2,
  NAME_MAX_LENGTH: 80,
  EMAIL_MAX_LENGTH: 254,
} as const;

export const AUTH_LIMITS = {
  MAX_CONCURRENT_HASHES: 2,
  MAX_ACTIVE_SESSIONS_RETURNED: 50,
} as const;
