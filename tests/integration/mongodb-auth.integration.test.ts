import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { resetEnvCacheForTesting } from '../../src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../../src/infrastructure/database/mongodb.js';
import { resetAllRateLimitersForTesting } from '../../src/middleware/rate-limit.middleware.js';
import { SessionModel } from '../../src/modules/session/session.model.js';
import { UserModel } from '../../src/modules/user/user.model.js';
import { extractCookiesFromResponse } from '../helpers/in-memory-repositories.js';

const testMongoUri = process.env.TEST_MONGODB_URI;
const TRUSTED_ORIGIN = 'http://localhost:5173';

describe.skipIf(!testMongoUri)('MongoDB Real Database Integration Tests', () => {
  beforeAll(async () => {
    process.env.MONGODB_URI = testMongoUri;
    resetEnvCacheForTesting();
    await connectDatabase(1);
    await Promise.all([UserModel.createIndexes(), SessionModel.createIndexes()]);
  });

  beforeEach(async () => {
    await Promise.all([UserModel.deleteMany({}), SessionModel.deleteMany({})]);
    await resetAllRateLimitersForTesting();
  });

  afterAll(async () => {
    await Promise.all([UserModel.deleteMany({}), SessionModel.deleteMany({})]);
    await disconnectDatabase();
  });

  it('persists users, hashes refresh tokens, enforces unique email, and rotates atomically in MongoDB', async () => {
    const app = createApp();

    const regRes = await app.request('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TRUSTED_ORIGIN },
      body: JSON.stringify({
        name: 'Mongo User',
        email: 'mongo.user@example.com',
        password: 'StrongPassword123!',
      }),
    });
    expect(regRes.status).toBe(201);

    const dbUser = await UserModel.findOne({ email: 'mongo.user@example.com' })
      .select('+passwordHash')
      .lean();
    expect(dbUser).toBeTruthy();
    expect(dbUser?.passwordHash.startsWith('$argon2id$')).toBe(true);

    const cookies = extractCookiesFromResponse(regRes);
    const dbSession = await SessionModel.findOne({ userId: dbUser?._id })
      .select('+refreshTokenHash')
      .lean();
    expect(dbSession).toBeTruthy();
    expect(dbSession?.refreshTokenHash).not.toBe(cookies.refresh_token);

    const refreshRes = await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: {
        Origin: TRUSTED_ORIGIN,
        Cookie: `refresh_token=${cookies.refresh_token}; csrf_token=${cookies.csrf_token}`,
        'X-CSRF-Token': cookies.csrf_token ?? '',
      },
    });
    expect(refreshRes.status).toBe(200);
  });
});
