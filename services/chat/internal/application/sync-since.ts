import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import type { Message } from '@chat/domain/message.js';
import type { SyncReader } from './ports.js';

export const DEFAULT_SYNC_LIMIT = 100;
export const MAX_SYNC_LIMIT = 500;

export interface SyncSinceInput {
  readonly userId: string;
  readonly since: number;
  readonly limit: number;
}

export interface SyncPage {
  readonly items: readonly Message[];
  readonly nextSince: number;
  readonly hasMore: boolean;
}

/**
 * FR-9.3, D-19: everything since a `seq`, without refetching history. One
 * row past `limit` is read to learn whether another page exists, rather than
 * a second count query.
 */
export const syncSince = async (
  ports: { sync: SyncReader },
  input: SyncSinceInput,
): Promise<Result<SyncPage, AppError>> => {
  if (!Number.isInteger(input.since) || input.since < 0) {
    return err(invalid('since must be a non-negative integer'));
  }
  if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > MAX_SYNC_LIMIT) {
    return err(invalid(`limit must be 1-${MAX_SYNC_LIMIT}`));
  }

  const rows = await ports.sync.messagesSince(input.userId, input.since, input.limit + 1);
  if (!rows.ok) return rows;

  const hasMore = rows.value.length > input.limit;
  const items = hasMore ? rows.value.slice(0, input.limit) : rows.value;
  const last = items[items.length - 1];
  return ok({ items, nextSince: last === undefined ? input.since : last.seq, hasMore });
};
