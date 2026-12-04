import { Types } from 'mongoose';
import { PAGINATION } from '../config/constants.js';
import { AppError } from '../core/errors/app.error.js';
import type { CursorPageMeta } from '../core/types/common.types.js';

export interface DecodedCursor {
  createdAt: Date;
  id: string;
}

export function normalizePageLimit(rawLimit?: number): number {
  if (rawLimit === undefined || !Number.isFinite(rawLimit)) {
    return PAGINATION.DEFAULT_LIMIT;
  }
  const intLimit = Math.trunc(rawLimit);
  if (intLimit < 1) {
    return 1;
  }
  return Math.min(intLimit, PAGINATION.MAX_LIMIT);
}

export function encodeCursor(createdAt: Date, id: string): string {
  const payload = JSON.stringify({
    t: createdAt.toISOString(),
    i: id,
  });
  return Buffer.from(payload, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): DecodedCursor {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('t' in parsed) ||
      !('i' in parsed) ||
      typeof parsed.t !== 'string' ||
      typeof parsed.i !== 'string'
    ) {
      throw new Error('Malformed cursor structure');
    }

    const createdAt = new Date(parsed.t);
    if (Number.isNaN(createdAt.getTime())) {
      throw new Error('Invalid cursor timestamp');
    }

    if (!Types.ObjectId.isValid(parsed.i) && !/^[0-9a-f-]{36}$/i.test(parsed.i)) {
      throw new Error('Invalid cursor identifier');
    }

    return { createdAt, id: parsed.i };
  } catch {
    throw AppError.badRequest('Invalid pagination cursor');
  }
}

export function buildCursorPageMeta<T>(
  itemsPlusOne: T[],
  limit: number,
  getCursorParts: (item: T) => { createdAt: Date; id: string },
): { items: T[]; meta: CursorPageMeta } {
  const hasNextPage = itemsPlusOne.length > limit;
  const items = hasNextPage ? itemsPlusOne.slice(0, limit) : itemsPlusOne;
  const lastItem = items.at(-1);

  return {
    items,
    meta: {
      limit,
      hasNextPage,
      nextCursor:
        hasNextPage && lastItem
          ? (() => {
              const parts = getCursorParts(lastItem);
              return encodeCursor(parts.createdAt, parts.id);
            })()
          : null,
    },
  };
}
