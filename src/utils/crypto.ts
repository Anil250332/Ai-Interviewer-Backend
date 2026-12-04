import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

export function generateTokenId(): string {
  return randomUUID();
}

export function generateRandomSecret(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function hashToken(rawToken: string, secret: string): string {
  return createHmac('sha256', secret).update(rawToken).digest('hex');
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}
