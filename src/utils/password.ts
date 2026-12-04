import argon2 from 'argon2';
import pLimit from 'p-limit';
import { AUTH_LIMITS } from '../config/constants.js';
import { ARGON2_OPTIONS } from '../config/security.js';

const hashConcurrencyLimit = pLimit(AUTH_LIMITS.MAX_CONCURRENT_HASHES);

export async function hashPassword(plainPassword: string): Promise<string> {
  return hashConcurrencyLimit(() => argon2.hash(plainPassword, ARGON2_OPTIONS));
}

export async function verifyPassword(
  passwordHash: string,
  plainPassword: string,
): Promise<boolean> {
  if (!passwordHash || !plainPassword) {
    return false;
  }

  return hashConcurrencyLimit(async () => {
    try {
      return await argon2.verify(passwordHash, plainPassword);
    } catch {
      return false;
    }
  });
}

export function needsPasswordRehash(passwordHash: string): boolean {
  try {
    return argon2.needsRehash(passwordHash, ARGON2_OPTIONS);
  } catch {
    return false;
  }
}
