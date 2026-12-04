import { SignJWT, errors as joseErrors, jwtVerify } from 'jose';
import { TOKEN_TYPES, USER_ROLES, type UserRole } from '../config/constants.js';
import { getEnv } from '../config/env.js';
import { AppError } from '../core/errors/app.error.js';
import { ERROR_CODES } from '../core/errors/error.codes.js';
import { generateTokenId } from './crypto.js';

const JWT_ALGORITHM = 'HS256';
const textEncoder = new TextEncoder();

export interface AccessTokenClaims {
  sub: string;
  role: UserRole;
  fid: string;
  jti: string;
  type: typeof TOKEN_TYPES.ACCESS;
}

export interface RefreshTokenClaims {
  sub: string;
  sid: string;
  fid: string;
  jti: string;
  type: typeof TOKEN_TYPES.REFRESH;
}

function encodeSecret(secret: string): Uint8Array {
  return textEncoder.encode(secret);
}

export async function signAccessToken(input: {
  userId: string;
  role: UserRole;
  tokenFamilyId: string;
  expiresIn?: string;
}): Promise<{ token: string; tokenId: string; expiresInMs: number }> {
  const env = getEnv();
  const tokenId = generateTokenId();
  const expiresIn = input.expiresIn ?? env.JWT_ACCESS_EXPIRES_IN;

  const token = await new SignJWT({
    role: input.role,
    fid: input.tokenFamilyId,
    type: TOKEN_TYPES.ACCESS,
  })
    .setProtectedHeader({ alg: JWT_ALGORITHM, typ: 'JWT' })
    .setSubject(input.userId)
    .setIssuer(env.JWT_ISSUER)
    .setAudience(env.JWT_AUDIENCE)
    .setJti(tokenId)
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(encodeSecret(env.JWT_ACCESS_SECRET));

  return {
    token,
    tokenId,
    expiresInMs: env.JWT_ACCESS_EXPIRES_MS,
  };
}

export async function signRefreshToken(input: {
  userId: string;
  sessionId: string;
  tokenFamilyId: string;
  expiresIn?: string;
}): Promise<{ token: string; tokenId: string; expiresAt: Date }> {
  const env = getEnv();
  const tokenId = generateTokenId();
  const expiresIn = input.expiresIn ?? env.JWT_REFRESH_EXPIRES_IN;

  const token = await new SignJWT({
    sid: input.sessionId,
    fid: input.tokenFamilyId,
    type: TOKEN_TYPES.REFRESH,
  })
    .setProtectedHeader({ alg: JWT_ALGORITHM, typ: 'JWT' })
    .setSubject(input.userId)
    .setIssuer(env.JWT_ISSUER)
    .setAudience(env.JWT_AUDIENCE)
    .setJti(tokenId)
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(encodeSecret(env.JWT_REFRESH_SECRET));

  return {
    token,
    tokenId,
    expiresAt: new Date(Date.now() + env.JWT_REFRESH_EXPIRES_MS),
  };
}

function mapJwtVerifyError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }
  if (error instanceof joseErrors.JWTExpired) {
    return AppError.unauthorized('Token has expired', ERROR_CODES.TOKEN_EXPIRED);
  }
  return AppError.unauthorized('Invalid or malformed token', ERROR_CODES.INVALID_TOKEN);
}

export async function verifyAccessToken(token: string): Promise<AccessTokenClaims> {
  const env = getEnv();
  try {
    const { payload } = await jwtVerify(token, encodeSecret(env.JWT_ACCESS_SECRET), {
      algorithms: [JWT_ALGORITHM],
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      clockTolerance: 5,
    });

    if (
      typeof payload.sub !== 'string' ||
      typeof payload.jti !== 'string' ||
      typeof payload.fid !== 'string' ||
      payload.type !== TOKEN_TYPES.ACCESS ||
      typeof payload.role !== 'string' ||
      !(USER_ROLES as readonly string[]).includes(payload.role)
    ) {
      throw AppError.unauthorized('Invalid access token claims', ERROR_CODES.INVALID_TOKEN);
    }

    return {
      sub: payload.sub,
      role: payload.role as UserRole,
      fid: payload.fid,
      jti: payload.jti,
      type: TOKEN_TYPES.ACCESS,
    };
  } catch (error) {
    throw mapJwtVerifyError(error);
  }
}

export async function verifyRefreshToken(token: string): Promise<RefreshTokenClaims> {
  const env = getEnv();
  try {
    const { payload } = await jwtVerify(token, encodeSecret(env.JWT_REFRESH_SECRET), {
      algorithms: [JWT_ALGORITHM],
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      clockTolerance: 5,
    });

    if (
      typeof payload.sub !== 'string' ||
      typeof payload.jti !== 'string' ||
      typeof payload.sid !== 'string' ||
      typeof payload.fid !== 'string' ||
      payload.type !== TOKEN_TYPES.REFRESH
    ) {
      throw AppError.unauthorized('Invalid refresh token claims', ERROR_CODES.INVALID_TOKEN);
    }

    return {
      sub: payload.sub,
      sid: payload.sid,
      fid: payload.fid,
      jti: payload.jti,
      type: TOKEN_TYPES.REFRESH,
    };
  } catch (error) {
    throw mapJwtVerifyError(error);
  }
}
