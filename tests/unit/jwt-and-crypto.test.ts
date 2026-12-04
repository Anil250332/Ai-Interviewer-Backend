import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { getEnv } from '../../src/config/env.js';
import { ERROR_CODES } from '../../src/core/errors/error.codes.js';
import { hashToken, timingSafeEqualStrings } from '../../src/utils/crypto.js';
import {
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} from '../../src/utils/jwt.js';

describe('JWT and Crypto utilities', () => {
  it('signs and verifies access and refresh tokens with strict claims', async () => {
    const access = await signAccessToken({
      userId: '66f1b8c2a9d1e0f123456789',
      role: 'user',
      tokenFamilyId: 'fam-123',
    });
    const refresh = await signRefreshToken({
      userId: '66f1b8c2a9d1e0f123456789',
      sessionId: 'sess-456',
      tokenFamilyId: 'fam-123',
    });

    const accessClaims = await verifyAccessToken(access.token);
    expect(accessClaims).toEqual({
      sub: '66f1b8c2a9d1e0f123456789',
      role: 'user',
      fid: 'fam-123',
      jti: access.tokenId,
      type: 'access',
    });

    const refreshClaims = await verifyRefreshToken(refresh.token);
    expect(refreshClaims).toEqual({
      sub: '66f1b8c2a9d1e0f123456789',
      sid: 'sess-456',
      fid: 'fam-123',
      jti: refresh.tokenId,
      type: 'refresh',
    });
  });

  it('rejects access/refresh token confusion and tampered signatures', async () => {
    const access = await signAccessToken({
      userId: '66f1b8c2a9d1e0f123456789',
      role: 'user',
      tokenFamilyId: 'fam-123',
    });
    const refresh = await signRefreshToken({
      userId: '66f1b8c2a9d1e0f123456789',
      sessionId: 'sess-456',
      tokenFamilyId: 'fam-123',
    });

    await expect(verifyRefreshToken(access.token)).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.INVALID_TOKEN,
    });
    await expect(verifyAccessToken(refresh.token)).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.INVALID_TOKEN,
    });

    const tampered = `${access.token.slice(0, -4)}zzzz`;
    await expect(verifyAccessToken(tampered)).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.INVALID_TOKEN,
    });
  });

  it('rejects expired tokens with TOKEN_EXPIRED', async () => {
    const env = getEnv();
    const expiredJwt = await new SignJWT({
      role: 'user',
      fid: 'fam-123',
      type: 'access',
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject('66f1b8c2a9d1e0f123456789')
      .setIssuer(env.JWT_ISSUER)
      .setAudience(env.JWT_AUDIENCE)
      .setJti('jti-expired')
      .setIssuedAt(Math.floor(Date.now() / 1000) - 120)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(new TextEncoder().encode(env.JWT_ACCESS_SECRET));

    await expect(verifyAccessToken(expiredJwt)).rejects.toMatchObject({
      statusCode: 401,
      code: ERROR_CODES.TOKEN_EXPIRED,
    });
  });

  it('hashes refresh tokens deterministically and compares strings in constant time', () => {
    const h1 = hashToken('token-abc', 'secret-1');
    const h2 = hashToken('token-abc', 'secret-1');
    const h3 = hashToken('token-abc', 'secret-2');

    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).toHaveLength(64);
    expect(timingSafeEqualStrings('abc123', 'abc123')).toBe(true);
    expect(timingSafeEqualStrings('abc123', 'abc124')).toBe(false);
    expect(timingSafeEqualStrings('abc', 'abcd')).toBe(false);
  });
});
