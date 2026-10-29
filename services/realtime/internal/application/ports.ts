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

/** One reaction on a message, as carried by the event (D-129) — just enough to group and count. */
export interface ReactionRow {
  readonly userId: string;
  readonly code: string;
}
