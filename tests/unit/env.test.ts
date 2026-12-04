import { describe, expect, it } from 'vitest';
import { parseDurationToMs, parseEnv } from '../../src/config/env.js';

const validBaseEnv = {
  NODE_ENV: 'development',
  PORT: '5000',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/testdb',
  FRONTEND_URL: 'http://localhost:5173/',
  JWT_ACCESS_SECRET: 'a_very_secure_access_secret_string_at_least_32_chars',
  JWT_REFRESH_SECRET: 'b_very_secure_refresh_secret_string_at_least_32_chars',
  JWT_ACCESS_EXPIRES_IN: '15m',
  JWT_REFRESH_EXPIRES_IN: '7d',
  JWT_ISSUER: 'ai-voice-interviewer',
  JWT_AUDIENCE: 'ai-voice-interviewer-client',
  LOG_LEVEL: 'info',
  RATE_LIMIT_ENABLED: 'true',
  RATE_LIMIT_STORE: 'memory',
};

describe('Environment validation', () => {
  it('parses valid environment configuration and normalizes origin slashes', () => {
    const parsed = parseEnv(validBaseEnv);
    expect(parsed.FRONTEND_URL).toBe('http://localhost:5173');
    expect(parsed.CORS_ALLOWED_ORIGINS).toEqual(['http://localhost:5173']);
    expect(parsed.JWT_ACCESS_EXPIRES_MS).toBe(15 * 60 * 1000);
    expect(parsed.JWT_REFRESH_EXPIRES_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(parsed.API_DOCS_ENABLED).toBe(true);
  });

  it('disables API_DOCS_ENABLED by default in production', () => {
    const parsed = parseEnv({
      ...validBaseEnv,
      NODE_ENV: 'production',
      FRONTEND_URL: 'https://interview.vercel.app',
      JWT_ACCESS_SECRET: '9c6f8e2b4d1a7c3f0e5b8d2a9f4c6e1b3a7d5c9f2e4b8a6c1d3e5f7a9b2c4d6e',
      JWT_REFRESH_SECRET: '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b',
    });
    expect(parsed.API_DOCS_ENABLED).toBe(false);
  });

  it('fails fast when MONGODB_URI is missing or malformed', () => {
    expect(() => parseEnv({ ...validBaseEnv, MONGODB_URI: '' })).toThrow(/MONGODB_URI/);
    expect(() => parseEnv({ ...validBaseEnv, MONGODB_URI: 'postgres://localhost/db' })).toThrow(
      /MONGODB_URI/,
    );
  });

  it('fails fast when JWT secrets are short, identical, or weak in production', () => {
    expect(() => parseEnv({ ...validBaseEnv, JWT_ACCESS_SECRET: 'short' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
    expect(() =>
      parseEnv({
        ...validBaseEnv,
        JWT_REFRESH_SECRET: validBaseEnv.JWT_ACCESS_SECRET,
      }),
    ).toThrow(/must be different/);
    expect(() =>
      parseEnv({
        ...validBaseEnv,
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'this_contains_secret_word_and_is_long_enough_1234',
      }),
    ).toThrow(/placeholder/);
  });

  it('fails fast on invalid origins, invalid duration, and missing Upstash config', () => {
    expect(() => parseEnv({ ...validBaseEnv, FRONTEND_URL: 'http://localhost:5173/path' })).toThrow(
      /FRONTEND_URL/,
    );
    expect(() => parseEnv({ ...validBaseEnv, JWT_ACCESS_EXPIRES_IN: '15w' })).toThrow(
      /JWT_ACCESS_EXPIRES_IN/,
    );
    expect(() =>
      parseEnv({
        ...validBaseEnv,
        JWT_ACCESS_EXPIRES_IN: '8d',
        JWT_REFRESH_EXPIRES_IN: '7d',
      }),
    ).toThrow(/greater than JWT_ACCESS_EXPIRES_IN/);
    expect(() => parseEnv({ ...validBaseEnv, RATE_LIMIT_STORE: 'upstash' })).toThrow(
      /UPSTASH_REDIS_REST_URL/,
    );
  });

  it('parses duration strings accurately', () => {
    expect(parseDurationToMs('30s')).toBe(30_000);
    expect(parseDurationToMs('15m')).toBe(900_000);
    expect(parseDurationToMs('2h')).toBe(7_200_000);
    expect(parseDurationToMs('7d')).toBe(604_800_000);
    expect(() => parseDurationToMs('0m')).toThrow();
  });
});
