import type { MessageDto } from './message.js';

/**
 * `GET /api/v1/sync?since=<seq>&limit=<n>` — delta sync after being offline
 * (FR-9.3, D-19, UC-13).
 *
 * Every message **new or changed** after `since` in every conversation the
 * caller is currently a member of, oldest change first, never below the
 * caller's own `joinedAtSeq` in that conversation. A changed message — one
 * retracted, or whose reactions changed — comes back whole in its current
 * state, so the client replaces its copy by `id`.
 *
 * `since` is one number across every conversation: `seq` is one counter for
 * the whole table (D-48), and a change draws its mark from the same counter.
 * A device keeps `nextSince` and asks for what came after it, without
 * refetching any history.
 *
 * Paged: when `hasMore` is true, ask again with `since = nextSince`.
 * `nextSince` is `since` itself when `items` is empty. It can be higher than
 * every `seq` in `items` — that is a change, not a gap.
 */
export interface SyncPageDto {
  readonly items: readonly MessageDto[];
  readonly nextSince: number;
  readonly hasMore: boolean;
}
