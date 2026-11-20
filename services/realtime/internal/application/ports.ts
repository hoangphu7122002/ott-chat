import type { AppError, Clock, Result } from '@ott/kernel';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import type { Connection } from '@realtime/domain/connection.js';

export type { Clock };

/**
 * `(eventId, handler)` is the idempotency key (D-56), same pattern
 * `notification` and `analytics` already use — this string is the
 * `handler` half, shared by every use case in this service. It must never
 * change once deployed: changing it would make every already-processed
 * event look unprocessed again.
 */
export const HANDLER_NAME = 'realtime';

/** `public.processed_events`, from this consumer's side (D-56). */
export interface EventStore {
  claim(eventId: string, handler: string): Promise<Result<'claimed' | 'duplicate', AppError>>;
}

/**
 * What a use case needs from wherever open WebSocket connections are kept
 * (GLOSSARY.md "Connection"). Moved from `services/chat` (T7) — trimmed to
 * what fan-out needs: chat-ws keeps `register`, since connection lifecycle
 * stays chat's job.
 *
 * **May return a stale connection**: a client can vanish without telling
 * anyone, so a post to one of these can fail. The caller must treat that as
 * normal — forget the connection and carry on — never as an error worth
 * failing the send for.
 */
export interface ConnectionRepository {
  listForUsers(userIds: readonly string[]): Promise<Result<Connection[], AppError>>;

  /**
   * **Idempotent**: succeeds when the connection is already gone. API
   * Gateway does not promise to deliver `$disconnect` — it can arrive
   * twice, or never — so a caller must be able to call this any number of
   * times without it ever being an error.
   */
  forget(connectionId: string): Promise<Result<void, AppError>>;
}

/**
 * What a use case needs to push one already-committed frame down one open
 * connection. Moved from `services/chat` (T7) — it was defined there but
 * never constructed in production; `announceMessage` was its first real
 * caller.
 *
 * **Speaks `SocketFrame` (release #7), not `MessageDto` directly.** It spoke
 * `MessageDto` alone through release #6 because `message` was the only frame
 * kind fan-out ever sent; `announceReaction` (this ticket) is a second
 * caller that posts a `ReactionFrame` down the same connections, and a
 * `ConnectionPoster` that only knew how to wrap a `MessageDto` would have had
 * to grow a second method identical but for the envelope. One frame in, one
 * frame out — the caller decides which kind, this adapter only ships bytes.
 */
export interface ConnectionPoster {
  /**
   * Best-effort, one connection. **A failed post is not an error** — see
   * `ConnectionRepository.listForUsers` above. The caller (`announceMessage`,
   * `announceReaction`) must forget the connection and carry on, never fail
   * the send it is announcing.
   */
  post(connectionId: string, frame: SocketFrame): Promise<Result<void, AppError>>;
}

/**
 * FR-3.10, D-181 — what a presence push needs to know about open sockets, apart from where
 * to post (`ConnectionRepository`): who is connected right now, and whether one person is.
 * Both judge "live" by the heartbeat within `since` (the 2-minute window of FR-3.4), never by
 * the mere existence of a row: a row outlives its socket until `$disconnect` or the TTL sweep.
 */
export interface PresenceConnections {
  /**
   * Every open connection with a heartbeat at or after `since`, for **everyone at once** — one
   * read of the table, not a lookup per user. Callers keep the answer for a few seconds
   * (`OnlineConnectionsSource`); see the chat adapter's `listOnlineUserIds` for why this is a
   * scan.
   */
  listOnline(since: Date): Promise<Result<OnlineConnection[], AppError>>;

  /** Does `userId` hold at least one connection with a heartbeat at or after `since`? A fresh read. */
  hasLiveConnection(userId: string, since: Date): Promise<Result<boolean, AppError>>;
}

/** An open connection and whose it is — all a presence push needs of it. */
export interface OnlineConnection {
  readonly userId: string;
  readonly connectionId: string;
}

/**
 * `PresenceConnections.listOnline`, kept for a few seconds in this container and shared by every
 * presence event it handles (D-182). Built once per container by the entrypoint.
 */
export interface OnlineConnectionsSource {
  current(): Promise<Result<readonly OnlineConnection[], AppError>>;
}

/** Waiting, as a port so the debounce is tested without a real delay. */
export interface Sleeper {
  sleep(ms: number): Promise<void>;
}

/** One reaction on a message, as carried by the event (D-129) — just enough to group and count. */
export interface ReactionRow {
  readonly userId: string;
  readonly code: string;
}
