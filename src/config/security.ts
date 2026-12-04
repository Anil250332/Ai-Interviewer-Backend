import argon2 from 'argon2';
import { COOKIE_NAMES } from './constants.js';
import { getEnv } from './env.js';

export function getCorsAllowedOrigins(): string[] {
  return getEnv().CORS_ALLOWED_ORIGINS;
}

export function getRefreshCookieOptions() {
  const env = getEnv();
  return {
    name: COOKIE_NAMES.REFRESH_TOKEN,
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'Lax' as const,
    path: '/api/v1/auth',
    maxAge: Math.floor(env.JWT_REFRESH_EXPIRES_MS / 1000),
  };
}

export const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456, // 19 MiB (OWASP minimum recommended memory for Argon2id)
  timeCost: 2,
  parallelism: 1,
} as const;

export const RATE_LIMIT_POLICIES = {
  general: {
    limit: 100,
    windowMs: 60 * 1000, // 1 minute
  },
  login: {
    limit: 5,
    windowMs: 15 * 60 * 1000, // 15 minutes
  },
  register: {
    limit: 5,
    windowMs: 60 * 60 * 1000, // 1 hour
  },
  forgotPassword: {
    limit: 3,
    windowMs: 15 * 60 * 1000, // 15 minutes
  },
  refresh: {
    limit: 20,
    windowMs: 15 * 60 * 1000, // 15 minutes
  },
  futureAiGeneration: {
    limit: 10,
    windowMs: 60 * 1000, // 1 minute
  },
  futureInterviewCreation: {
    limit: 5,
    windowMs: 60 * 60 * 1000, // 1 hour
  },
} as const;

export const API_CSP_DIRECTIVES = {
  defaultSrc: ["'none'"],
  frameAncestors: ["'none'"],
  baseUri: ["'none'"],
  formAction: ["'none'"],
};

export function buildDocsCspHeader(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' https://cdn.jsdelivr.net`,
    "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
    "font-src 'self' https://cdn.jsdelivr.net data:",
    "img-src 'self' data: https:",
    "connect-src 'self' https://cdn.jsdelivr.net",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
  ].join('; ');
}
