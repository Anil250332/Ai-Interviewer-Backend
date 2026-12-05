import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

if (process.env.NODE_ENV !== 'test') {
  loadDotenv({ quiet: true });
}

const DURATION_REGEX = /^(\d+)([smhd])$/;

const DURATION_MULTIPLIERS_MS: Record<string, number> = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
};

export function parseDurationToMs(value: string): number {
  const match = DURATION_REGEX.exec(value.trim());
  if (!match) {
    throw new Error(`Invalid duration format: "${value}"`);
  }

  const amountStr = match[1];
  const unit = match[2];
  if (!amountStr || !unit) {
    throw new Error(`Invalid duration format: "${value}"`);
  }

  const multiplier = DURATION_MULTIPLIERS_MS[unit];
  if (!multiplier) {
    throw new Error(`Unsupported duration unit: "${unit}"`);
  }

  const amount = Number(amountStr);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error(`Duration must be a positive integer: "${value}"`);
  }

  return amount * multiplier;
}

const booleanStringSchema = (defaultValue: boolean) =>
  z
    .string()
    .optional()
    .transform((val, ctx) => {
      if (val === undefined || val === '') {
        return defaultValue;
      }
      const normalized = val.trim().toLowerCase();
      if (normalized === 'true' || normalized === '1') {
        return true;
      }
      if (normalized === 'false' || normalized === '0') {
        return false;
      }
      ctx.addIssue({
        code: 'custom',
        message: 'Must be "true" or "false"',
      });
      return z.NEVER;
    });

const httpOriginSchema = z
  .string()
  .trim()
  .refine(
    (value) => {
      try {
        const parsed = new URL(value);
        return (
          (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
          parsed.pathname === '/' &&
          !parsed.search &&
          !parsed.hash
        );
      } catch {
        return false;
      }
    },
    { message: 'Must be a valid HTTP/HTTPS origin without path, query, or hash' },
  )
  .transform((value) => value.replace(/\/+$/, ''));

const rawEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    MONGODB_URI: z
      .string({ error: 'MONGODB_URI is required' })
      .trim()
      .min(1, 'MONGODB_URI is required')
      .refine(
        (uri) => uri.startsWith('mongodb://') || uri.startsWith('mongodb+srv://'),
        'MONGODB_URI must start with mongodb:// or mongodb+srv://',
      ),
    FRONTEND_URL: httpOriginSchema.default('http://localhost:5173'),
    CORS_ALLOWED_ORIGINS: z.string().trim().optional().default(''),
    JWT_ACCESS_SECRET: z
      .string({ error: 'JWT_ACCESS_SECRET is required' })
      .trim()
      .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_REFRESH_SECRET: z
      .string({ error: 'JWT_REFRESH_SECRET is required' })
      .trim()
      .min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    JWT_ACCESS_EXPIRES_IN: z
      .string()
      .trim()
      .regex(DURATION_REGEX, 'JWT_ACCESS_EXPIRES_IN must match <number><s|m|h|d>')
      .default('15m'),
    JWT_REFRESH_EXPIRES_IN: z
      .string()
      .trim()
      .regex(DURATION_REGEX, 'JWT_REFRESH_EXPIRES_IN must match <number><s|m|h|d>')
      .default('7d'),
    JWT_ISSUER: z.string().trim().min(2).max(120).default('ai-voice-interviewer'),
    JWT_AUDIENCE: z.string().trim().min(2).max(120).default('ai-voice-interviewer-client'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    API_DOCS_ENABLED: z.string().optional(),
    TRUST_PROXY: booleanStringSchema(false),
    RATE_LIMIT_ENABLED: booleanStringSchema(true),
    RATE_LIMIT_STORE: z.enum(['memory', 'upstash']).default('memory'),
    UPSTASH_REDIS_REST_URL: z.string().trim().optional(),
    UPSTASH_REDIS_REST_TOKEN: z.string().trim().optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.JWT_ACCESS_SECRET &&
      data.JWT_REFRESH_SECRET &&
      data.JWT_ACCESS_SECRET === data.JWT_REFRESH_SECRET
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_REFRESH_SECRET must be different from JWT_ACCESS_SECRET',
      });
    }

    if (
      DURATION_REGEX.test(data.JWT_ACCESS_EXPIRES_IN) &&
      DURATION_REGEX.test(data.JWT_REFRESH_EXPIRES_IN)
    ) {
      const accessMs = parseDurationToMs(data.JWT_ACCESS_EXPIRES_IN);
      const refreshMs = parseDurationToMs(data.JWT_REFRESH_EXPIRES_IN);

      if (accessMs > 24 * 60 * 60 * 1000) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_ACCESS_EXPIRES_IN'],
          message: 'JWT_ACCESS_EXPIRES_IN should not exceed 24h for short-lived access tokens',
        });
      }

      if (refreshMs <= accessMs) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_REFRESH_EXPIRES_IN'],
          message: 'JWT_REFRESH_EXPIRES_IN must be greater than JWT_ACCESS_EXPIRES_IN',
        });
      }

      if (refreshMs > 90 * 24 * 60 * 60 * 1000) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_REFRESH_EXPIRES_IN'],
          message: 'JWT_REFRESH_EXPIRES_IN must not exceed 90d',
        });
      }
    }

    if (data.NODE_ENV === 'production') {
      const weakPatterns = ['changeme', 'secret', 'password', 'example', 'replace_me'];
      const lowerAccess = data.JWT_ACCESS_SECRET.toLowerCase();
      const lowerRefresh = data.JWT_REFRESH_SECRET.toLowerCase();
      if (weakPatterns.some((p) => lowerAccess.includes(p))) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_ACCESS_SECRET'],
          message: 'JWT_ACCESS_SECRET must not contain placeholder words in production',
        });
      }
      if (weakPatterns.some((p) => lowerRefresh.includes(p))) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_REFRESH_SECRET'],
          message: 'JWT_REFRESH_SECRET must not contain placeholder words in production',
        });
      }
    }

    if (data.CORS_ALLOWED_ORIGINS) {
      const extraOrigins = data.CORS_ALLOWED_ORIGINS.split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      for (const origin of extraOrigins) {
        const res = httpOriginSchema.safeParse(origin);
        if (!res.success) {
          ctx.addIssue({
            code: 'custom',
            path: ['CORS_ALLOWED_ORIGINS'],
            message: `Invalid CORS origin entry: "${origin}"`,
          });
        }
      }
    }

    if (data.RATE_LIMIT_STORE === 'upstash') {
      if (!data.UPSTASH_REDIS_REST_URL) {
        ctx.addIssue({
          code: 'custom',
          path: ['UPSTASH_REDIS_REST_URL'],
          message: 'UPSTASH_REDIS_REST_URL is required when RATE_LIMIT_STORE=upstash',
        });
      } else {
        try {
          const parsedUrl = new URL(data.UPSTASH_REDIS_REST_URL);
          if (parsedUrl.protocol !== 'https:') {
            ctx.addIssue({
              code: 'custom',
              path: ['UPSTASH_REDIS_REST_URL'],
              message: 'UPSTASH_REDIS_REST_URL must use https://',
            });
          }
        } catch {
          ctx.addIssue({
            code: 'custom',
            path: ['UPSTASH_REDIS_REST_URL'],
            message: 'UPSTASH_REDIS_REST_URL must be a valid URL',
          });
        }
      }

      if (!data.UPSTASH_REDIS_REST_TOKEN) {
        ctx.addIssue({
          code: 'custom',
          path: ['UPSTASH_REDIS_REST_TOKEN'],
          message: 'UPSTASH_REDIS_REST_TOKEN is required when RATE_LIMIT_STORE=upstash',
        });
      }
    }
  });

export interface AppEnvConfig {
  NODE_ENV: 'development' | 'test' | 'production';
  PORT: number;
  MONGODB_URI: string;
  FRONTEND_URL: string;
  CORS_ALLOWED_ORIGINS: string[];
  JWT_ACCESS_SECRET: string;
  JWT_REFRESH_SECRET: string;
  JWT_ACCESS_EXPIRES_IN: string;
  JWT_REFRESH_EXPIRES_IN: string;
  JWT_ACCESS_EXPIRES_MS: number;
  JWT_REFRESH_EXPIRES_MS: number;
  JWT_ISSUER: string;
  JWT_AUDIENCE: string;
  LOG_LEVEL: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  API_DOCS_ENABLED: boolean;
  TRUST_PROXY: boolean;
  RATE_LIMIT_ENABLED: boolean;
  RATE_LIMIT_STORE: 'memory' | 'upstash';
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
}

export function parseEnv(input: Record<string, string | undefined>): AppEnvConfig {
  const parsed = rawEnvSchema.safeParse(input);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }

  const data = parsed.data;
  const docsDefault = data.NODE_ENV !== 'production';
  const apiDocsParsed = booleanStringSchema(docsDefault).safeParse(data.API_DOCS_ENABLED);
  if (!apiDocsParsed.success) {
    throw new Error(
      'Invalid environment configuration: API_DOCS_ENABLED: Must be "true" or "false"',
    );
  }

  const extraOrigins = data.CORS_ALLOWED_ORIGINS
    ? data.CORS_ALLOWED_ORIGINS.split(',')
        .map((item) => item.trim().replace(/\/+$/, ''))
        .filter(Boolean)
    : [];

  return {
    NODE_ENV: data.NODE_ENV,
    PORT: data.PORT,
    MONGODB_URI: data.MONGODB_URI,
    FRONTEND_URL: data.FRONTEND_URL,
    CORS_ALLOWED_ORIGINS: Array.from(new Set([data.FRONTEND_URL, ...extraOrigins])),
    JWT_ACCESS_SECRET: data.JWT_ACCESS_SECRET,
    JWT_REFRESH_SECRET: data.JWT_REFRESH_SECRET,
    JWT_ACCESS_EXPIRES_IN: data.JWT_ACCESS_EXPIRES_IN,
    JWT_REFRESH_EXPIRES_IN: data.JWT_REFRESH_EXPIRES_IN,
    JWT_ACCESS_EXPIRES_MS: parseDurationToMs(data.JWT_ACCESS_EXPIRES_IN),
    JWT_REFRESH_EXPIRES_MS: parseDurationToMs(data.JWT_REFRESH_EXPIRES_IN),
    JWT_ISSUER: data.JWT_ISSUER,
    JWT_AUDIENCE: data.JWT_AUDIENCE,
    LOG_LEVEL: data.LOG_LEVEL,
    API_DOCS_ENABLED: apiDocsParsed.data,
    TRUST_PROXY: data.TRUST_PROXY,
    RATE_LIMIT_ENABLED: data.RATE_LIMIT_ENABLED,
    RATE_LIMIT_STORE: data.RATE_LIMIT_STORE,
    ...(data.UPSTASH_REDIS_REST_URL ? { UPSTASH_REDIS_REST_URL: data.UPSTASH_REDIS_REST_URL } : {}),
    ...(data.UPSTASH_REDIS_REST_TOKEN
      ? { UPSTASH_REDIS_REST_TOKEN: data.UPSTASH_REDIS_REST_TOKEN }
      : {}),
  };
}

let cachedEnv: AppEnvConfig | null = null;

export function getEnv(): AppEnvConfig {
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}

export function resetEnvCacheForTesting(): void {
  cachedEnv = null;
}
