import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import type { Message } from '@chat/domain/message.js';
import type { PollDto } from '@chat/contract/api/poll.js';
import type { PollRepository, ReactionRepository, SyncReader } from './ports.js';
import { loadPollViews } from './poll-view.js';
import type { ReactionSummary } from './read-history.js';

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
  /** Current reaction summaries per message id; empty when the port is absent. */
  readonly reactions: ReadonlyMap<string, readonly ReactionSummary[]>;
  /** FR-5.17 — current tallies of the polls in the delta, as this user sees them. */
  readonly polls: ReadonlyMap<string, PollDto>;
}

/**
 * FR-9.3, D-19: everything new or changed since a `seq`, without refetching
 * history. A changed message comes back whole, in its current state (a
 * retraction as its marker, with its current reactions). One
 * row past `limit` is read to learn whether another page exists, rather than
 * a second count query.
 */
export const syncSince = async (
  ports: { sync: SyncReader; reactions?: ReactionRepository; polls?: PollRepository },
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
  const entries = hasMore ? rows.value.slice(0, input.limit) : rows.value;
  const last = entries[entries.length - 1];
  const items = entries.map((entry) => entry.message);

  let reactions: ReadonlyMap<string, readonly ReactionSummary[]> = new Map();
  if (ports.reactions !== undefined && items.length > 0) {
    const summary = await ports.reactions.summarise(
      items.map((message) => message.id),
      input.userId,
    );
    if (!summary.ok) return summary;
    reactions = summary.value;
  }

  const polls = await loadPollViews(ports, items, input.userId);
  if (!polls.ok) return polls;

  return ok({
    items,
    nextSince: last === undefined ? input.since : last.syncSeq,
    hasMore,
    reactions,
    polls: polls.value,
  });
};
