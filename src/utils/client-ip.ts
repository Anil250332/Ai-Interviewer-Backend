import { isIP } from 'node:net';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context } from 'hono';
import { getEnv } from '../config/env.js';
import type { AppEnv } from '../core/types/context.types.js';

function stripIpv4MappedPrefix(ip: string): string {
  const trimmed = ip.trim();
  if (trimmed.toLowerCase().startsWith('::ffff:')) {
    const candidate = trimmed.slice(7);
    if (isIP(candidate) === 4) {
      return candidate;
    }
  }
  return trimmed;
}

function isPrivateOrProxyIp(ip: string): boolean {
  const normalized = stripIpv4MappedPrefix(ip).toLowerCase();
  const version = isIP(normalized);

  if (version === 4) {
    const parts = normalized.split('.').map(Number);
    const a = parts[0] ?? -1;
    const b = parts[1] ?? -1;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // RFC 6598 CGNAT / Render internal
    return false;
  }

  if (version === 6) {
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    if (normalized.startsWith('fe80:')) return true;
    return false;
  }

  return false;
}

function expandIpv6Hextets(ip: string): string[] | null {
  const withoutZone = ip.split('%')[0] ?? ip;
  const parts = withoutZone.split('::');
  if (parts.length > 2) return null;

  const left = parts[0] ? parts[0].split(':').filter(Boolean) : [];
  const right = parts[1] ? parts[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0 || (parts.length === 1 && missing !== 0)) return null;

  const full = [...left, ...Array<string>(missing).fill('0'), ...right];
  return full.map((segment) => segment.padStart(4, '0').toLowerCase());
}

export function normalizeIpForRateLimit(rawIp: string): string {
  const cleaned = stripIpv4MappedPrefix(rawIp);
  const version = isIP(cleaned);
  if (version === 4) {
    return cleaned;
  }
  if (version === 6) {
    // Group IPv6 addresses by /64 subnet to limit subnet rotation bypasses
    const hextets = expandIpv6Hextets(cleaned);
    if (hextets && hextets.length >= 4) {
      return `${hextets.slice(0, 4).join(':')}::/64`;
    }
    return cleaned.toLowerCase();
  }
  return 'unknown';
}

function readSocketAddress(c: Context<AppEnv>): string | undefined {
  try {
    const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
    if (!env?.incoming?.socket) {
      return undefined;
    }
    const info = getConnInfo(c);
    return info.remote.address;
  } catch {
    return undefined;
  }
}

export function extractClientIp(c: Context<AppEnv>): string {
  const env = getEnv();
  const socketAddress = readSocketAddress(c);
  const normalizedSocket = socketAddress ? stripIpv4MappedPrefix(socketAddress) : undefined;

  if (!env.TRUST_PROXY) {
    return normalizedSocket && isIP(normalizedSocket)
      ? normalizeIpForRateLimit(normalizedSocket)
      : '127.0.0.1';
  }

  // If a real TCP peer exists and is NOT a private/proxy hop, do not trust forwarding headers
  if (normalizedSocket && isIP(normalizedSocket) && !isPrivateOrProxyIp(normalizedSocket)) {
    return normalizeIpForRateLimit(normalizedSocket);
  }

  // Render / Cloudflare edge headers (overwritten at edge)
  for (const headerName of ['true-client-ip', 'cf-connecting-ip'] as const) {
    const candidate = c.req.header(headerName);
    if (candidate) {
      const cleaned = stripIpv4MappedPrefix(candidate);
      if (isIP(cleaned)) {
        return normalizeIpForRateLimit(cleaned);
      }
    }
  }

  // Walk X-Forwarded-For right-to-left to avoid trusting leftmost client-spoofed entries
  const xff = c.req.header('x-forwarded-for');
  if (xff) {
    const entries = xff
      .split(',')
      .map((entry) => stripIpv4MappedPrefix(entry))
      .filter((entry) => isIP(entry) !== 0);

    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const candidate = entries[i];
      if (candidate && !isPrivateOrProxyIp(candidate)) {
        return normalizeIpForRateLimit(candidate);
      }
    }

    const firstValid = entries[0];
    if (firstValid) {
      return normalizeIpForRateLimit(firstValid);
    }
  }

  return normalizedSocket && isIP(normalizedSocket)
    ? normalizeIpForRateLimit(normalizedSocket)
    : '127.0.0.1';
}
