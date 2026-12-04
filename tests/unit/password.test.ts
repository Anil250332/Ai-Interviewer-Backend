import { describe, expect, it } from 'vitest';
import { hashPassword, needsPasswordRehash, verifyPassword } from '../../src/utils/password.js';

describe('Password hashing (Argon2id)', () => {
  it('hashes with Argon2id OWASP parameters and verifies matching password', async () => {
    const plain = 'StrongInterviewPass123!';
    const hash = await hashPassword(plain);

    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash).toContain('m=19456,t=2,p=1');
    expect(needsPasswordRehash(hash)).toBe(false);

    await expect(verifyPassword(hash, plain)).resolves.toBe(true);
    await expect(verifyPassword(hash, 'WrongPassword123!')).resolves.toBe(false);
    await expect(verifyPassword(hash, '')).resolves.toBe(false);
    await expect(verifyPassword('not-a-valid-hash', plain)).resolves.toBe(false);
  });

  it('safely executes bounded concurrent hashing requests', async () => {
    const hashes = await Promise.all([
      hashPassword('ConcurrentPass1!'),
      hashPassword('ConcurrentPass2!'),
      hashPassword('ConcurrentPass3!'),
    ]);
    expect(hashes).toHaveLength(3);
    for (const h of hashes) {
      expect(h.startsWith('$argon2id$')).toBe(true);
    }
  });
});
