import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import { resetEnvCacheForTesting } from '../../src/config/env.js';
import type { AppEnv } from '../../src/core/types/context.types.js';
import { LoginRequestSchema, RegisterRequestSchema } from '../../src/modules/auth/auth.schema.js';
import { UpdateMeRequestSchema } from '../../src/modules/user/user.schema.js';
import { extractClientIp, normalizeIpForRateLimit } from '../../src/utils/client-ip.js';

describe('Client IP extraction and strict request schemas', () => {
  afterEach(() => {
    process.env.TRUST_PROXY = 'false';
    resetEnvCacheForTesting();
  });

  it('ignores spoofed forwarding headers when TRUST_PROXY is false', async () => {
    process.env.TRUST_PROXY = 'false';
    resetEnvCacheForTesting();

    const app = new Hono<AppEnv>();
    app.get('/ip', (c) => c.json({ ip: extractClientIp(c) }));

    const res = await app.request('/ip', {
      headers: {
        'x-forwarded-for': '203.0.113.55',
        'cf-connecting-ip': '198.51.100.12',
        'true-client-ip': '192.0.2.88',
      },
    });
    expect(await res.json()).toEqual({ ip: '127.0.0.1' });
  });

  it('uses trusted proxy headers safely and ignores leftmost spoofed XFF when TRUST_PROXY is true', async () => {
    process.env.TRUST_PROXY = 'true';
    resetEnvCacheForTesting();

    const app = new Hono<AppEnv>();
    app.get('/ip', (c) => c.json({ ip: extractClientIp(c) }));

    const resXff = await app.request('/ip', {
      headers: {
        'x-forwarded-for': '198.51.100.1, 203.0.113.77, 10.0.0.5',
      },
    });
    expect(await resXff.json()).toEqual({ ip: '203.0.113.77' });

    const resCf = await app.request('/ip', {
      headers: {
        'cf-connecting-ip': '2001:db8:abcd:0012:ffff:1234:5678:9abc',
        'x-forwarded-for': '198.51.100.1',
      },
    });
    expect(await resCf.json()).toEqual({ ip: '2001:0db8:abcd:0012::/64' });
  });

  it('normalizes IPv4-mapped IPv6 and /64 IPv6 prefixes', () => {
    expect(normalizeIpForRateLimit('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(normalizeIpForRateLimit('2001:db8:1:2::99')).toBe('2001:0db8:0001:0002::/64');
  });

  it('rejects mass assignment, weak passwords, and NoSQL operators in Zod schemas', () => {
    expect(
      RegisterRequestSchema.safeParse({
        name: 'Avery',
        email: 'Avery@Example.COM',
        password: 'StrongPassword1',
        role: 'admin',
      }).success,
    ).toBe(false);

    expect(
      RegisterRequestSchema.safeParse({
        name: 'Avery',
        email: 'avery@example.com',
        password: 'weak',
      }).success,
    ).toBe(false);

    expect(
      LoginRequestSchema.safeParse({
        email: { $ne: null },
        password: 'StrongPassword1',
      }).success,
    ).toBe(false);

    expect(
      UpdateMeRequestSchema.safeParse({
        name: 'Valid Name',
        isActive: false,
      }).success,
    ).toBe(false);
  });
});
