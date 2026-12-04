import type { ClientRateLimitInfo, HonoConfigType, Store } from 'hono-rate-limiter';
import { LRUCache } from 'lru-cache';
import { TIMEOUTS } from '../../config/constants.js';
import { getEnv } from '../../config/env.js';
import { getLogger } from '../../core/logger/logger.js';
import type { AppEnv } from '../../core/types/context.types.js';

interface MemoryBucket {
  totalHits: number;
  resetAtMs: number;
}

/**
 * Memory-bounded fixed-window rate-limit store backed by LRUCache.
 * Prevents unbounded memory growth under distributed key/IP spray on 512 MB instances.
 */
export class BoundedMemoryRateLimitStore implements Store<AppEnv> {
  public readonly localKeys = true;
  public readonly prefix: string;
  private windowMs = 60_000;
  private readonly cache: LRUCache<string, MemoryBucket>;

  constructor(options?: { prefix?: string; maxKeys?: number }) {
    this.prefix = options?.prefix ?? 'rl';
    this.cache = new LRUCache<string, MemoryBucket>({
      max: options?.maxKeys ?? 10_000,
    });
  }

  init(options: HonoConfigType<AppEnv>): void {
    this.windowMs = options.windowMs;
  }

  private fullKey(key: string): string {
    return `${this.prefix}:${key}`;
  }

  get(key: string): ClientRateLimitInfo | undefined {
    const now = Date.now();
    const bucket = this.cache.get(this.fullKey(key));
    if (!bucket || bucket.resetAtMs <= now) {
      return undefined;
    }
    return {
      totalHits: bucket.totalHits,
      resetTime: new Date(bucket.resetAtMs),
    };
  }

  increment(key: string): ClientRateLimitInfo {
    const now = Date.now();
    const fullKey = this.fullKey(key);
    const existing = this.cache.get(fullKey);

    if (!existing || existing.resetAtMs <= now) {
      const resetAtMs = now + this.windowMs;
      this.cache.set(fullKey, { totalHits: 1, resetAtMs }, { ttl: this.windowMs });
      return {
        totalHits: 1,
        resetTime: new Date(resetAtMs),
      };
    }

    const updatedHits = existing.totalHits + 1;
    const remainingTtlMs = Math.max(1, existing.resetAtMs - now);
    this.cache.set(
      fullKey,
      { totalHits: updatedHits, resetAtMs: existing.resetAtMs },
      { ttl: remainingTtlMs },
    );

    return {
      totalHits: updatedHits,
      resetTime: new Date(existing.resetAtMs),
    };
  }

  decrement(key: string): void {
    const now = Date.now();
    const fullKey = this.fullKey(key);
    const existing = this.cache.get(fullKey);
    if (!existing || existing.resetAtMs <= now) {
      return;
    }
    const nextHits = Math.max(0, existing.totalHits - 1);
    if (nextHits === 0) {
      this.cache.delete(fullKey);
      return;
    }
    this.cache.set(
      fullKey,
      { totalHits: nextHits, resetAtMs: existing.resetAtMs },
      { ttl: Math.max(1, existing.resetAtMs - now) },
    );
  }

  resetKey(key: string): void {
    this.cache.delete(this.fullKey(key));
  }

  resetAll(): void {
    this.cache.clear();
  }

  shutdown(): void {
    this.cache.clear();
  }
}

/**
 * Optional distributed Upstash REST rate-limit adapter using native fetch (no external Redis SDK).
 * Falls back safely to the bounded in-memory store if Upstash is temporarily unreachable.
 */
export class UpstashRestRateLimitStore implements Store<AppEnv> {
  public readonly localKeys = false;
  public readonly prefix: string;
  private windowMs = 60_000;
  private readonly fallback: BoundedMemoryRateLimitStore;

  constructor(
    private readonly restUrl: string,
    private readonly restToken: string,
    options?: { prefix?: string },
  ) {
    this.prefix = options?.prefix ?? 'rl';
    this.fallback = new BoundedMemoryRateLimitStore({ prefix: this.prefix });
  }

  init(options: HonoConfigType<AppEnv>): void {
    this.windowMs = options.windowMs;
    this.fallback.init(options);
  }

  private fullKey(key: string): string {
    return `${this.prefix}:${key}`;
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    const namespacedKey = this.fullKey(key);
    try {
      const response = await fetch(`${this.restUrl.replace(/\/+$/, '')}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.restToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          ['INCR', namespacedKey],
          ['PTTL', namespacedKey],
        ]),
        signal: AbortSignal.timeout(Math.min(TIMEOUTS.EXTERNAL_API_MS, 2000)),
      });

      if (!response.ok) {
        throw new Error(`Upstash HTTP ${response.status}`);
      }

      const results = (await response.json()) as Array<{ result?: number }>;
      const totalHits = Number(results[0]?.result ?? 1);
      let pttl = Number(results[1]?.result ?? -1);

      if (pttl < 0) {
        await fetch(
          `${this.restUrl.replace(/\/+$/, '')}/pexpire/${encodeURIComponent(namespacedKey)}/${this.windowMs}`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${this.restToken}` },
            signal: AbortSignal.timeout(1500),
          },
        );
        pttl = this.windowMs;
      }

      return {
        totalHits,
        resetTime: new Date(Date.now() + Math.max(1, pttl)),
      };
    } catch (error) {
      getLogger().warn(
        { err: error instanceof Error ? error.message : 'Upstash error' },
        'Upstash rate-limit store unavailable, using bounded memory fallback',
      );
      return this.fallback.increment(key);
    }
  }

  async decrement(key: string): Promise<void> {
    try {
      await fetch(
        `${this.restUrl.replace(/\/+$/, '')}/decr/${encodeURIComponent(this.fullKey(key))}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${this.restToken}` },
          signal: AbortSignal.timeout(1500),
        },
      );
    } catch {
      this.fallback.decrement(key);
    }
  }

  async resetKey(key: string): Promise<void> {
    try {
      await fetch(
        `${this.restUrl.replace(/\/+$/, '')}/del/${encodeURIComponent(this.fullKey(key))}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${this.restToken}` },
          signal: AbortSignal.timeout(1500),
        },
      );
    } catch {
      this.fallback.resetKey(key);
    }
  }

  resetAll(): void {
    this.fallback.resetAll();
  }
}

export function createRateLimitStore(prefix: string): Store<AppEnv> {
  const env = getEnv();
  if (
    env.RATE_LIMIT_STORE === 'upstash' &&
    env.UPSTASH_REDIS_REST_URL &&
    env.UPSTASH_REDIS_REST_TOKEN
  ) {
    return new UpstashRestRateLimitStore(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN, {
      prefix,
    });
  }
  return new BoundedMemoryRateLimitStore({ prefix });
}

/**
 * Bounded cache tracking recently revoked token families for fast access-token revocation checks.
 */
class RevokedTokenFamilyCache {
  private cache: LRUCache<string, true> | null = null;

  private getCache(): LRUCache<string, true> {
    if (!this.cache) {
      const env = getEnv();
      this.cache = new LRUCache<string, true>({
        max: 5_000,
        ttl: env.JWT_ACCESS_EXPIRES_MS,
      });
    }
    return this.cache;
  }

  markRevoked(tokenFamilyId: string): void {
    this.getCache().set(tokenFamilyId, true);
  }

  isRevoked(tokenFamilyId: string): boolean {
    return this.getCache().has(tokenFamilyId);
  }

  clear(): void {
    this.cache?.clear();
  }
}

export const revokedTokenFamilyCache = new RevokedTokenFamilyCache();
