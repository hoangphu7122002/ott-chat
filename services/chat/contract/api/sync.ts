import type { MessageDto } from './message.js';

/**
 * `GET /api/v1/sync?since=<seq>&limit=<n>` — delta sync after being offline
 * (FR-9.3, D-19, UC-13).
 *
 * Every message with `seq > since` in every conversation the caller is
 * currently a member of, oldest first, never below the caller's own
 * `joinedAtSeq` in that conversation. `seq` is one counter for the whole
 * table (D-48), so a single number is a cursor across every conversation at
 * once: a device keeps the highest `seq` it has seen and asks for what came
 * after it, without refetching any history.
 *
 * Paged: when `hasMore` is true, ask again with `since = nextSince`.
 * `nextSince` is `since` itself when `items` is empty.
 *
 * Scope: new messages. A change to an *older* message while offline (a
 * reaction, a retraction) does not move its `seq` and is not in this delta —
 * it arrives with the history page that contains that message.
 */
export interface SyncPageDto {
  readonly items: readonly MessageDto[];
  readonly nextSince: number;
  readonly hasMore: boolean;
}
