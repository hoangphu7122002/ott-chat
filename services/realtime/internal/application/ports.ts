import type { AppError, Clock, Result } from '@ott/kernel';
import type { MessageDto } from '@chat/contract/api/message.js';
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

/** One active member of a conversation — just enough to address them. */
export interface Member {
  readonly userId: string;
}

/**
 * What this consumer needs from chat's membership table to fan a
 * `MessageSent` event out (D-06 cross-schema read — chat owns
 * `conversation_members`, but reading it never reaches into chat's
 * `internal/`, rule 4 is about code, never about a shared table).
 *
 * Unlike `notification`'s `ConversationMembership.listActiveRecipients`,
 * this **does not exclude the sender**: the sender's own other devices must
 * receive the announcement too (FR-9.1), because they are a member like
 * anyone else. Membership is read fresh, right now — not filtered by the
 * message's `seq` — so a member who joined after the message still receives
 * it, and a removed member receives nothing (FR-2.4).
 */
export interface MembershipRepository {
  listMembers(conversationId: string): Promise<Result<Member[], AppError>>;
}

/**
 * What this consumer needs from chat's own message store. `MessageSentEvent`
 * (the thing actually on the bus) carries only a truncated `preview` — never
 * enough to rebuild the wire shape the socket promises (release #4 T0:
 * "the same `MessageDto` the HTTP route returns, never a variant"). This
 * port is how `realtime` reads the authoritative row instead of guessing at
 * one from the event (another D-06 cross-schema read).
 */
export interface MessageRepository {
  findById(messageId: string): Promise<Result<MessageDto | null, AppError>>;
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

/** One row of `chat.reactions` (release #7) — just enough to group and count. */
export interface ReactionRow {
  readonly userId: string;
  readonly code: string;
}

/**
 * What this consumer needs from chat's own `chat.reactions` table (D-06
 * cross-schema read, same shape as `MessageRepository` above) to fan a
 * `ReactionAdded` event out. Returns every reactor on the message, raw —
 * never pre-aggregated — because `ReactionSummaryDto.mine` differs **per
 * recipient** (whether *that* connection's own user is among the reactors),
 * which a single aggregated query computed for one caller cannot serve to
 * every connection at once. `announceReaction` groups these once and asks
 * "mine?" per connection instead of re-querying per connection.
 */
export interface ReactionRepository {
  listForMessage(messageId: string): Promise<Result<ReactionRow[], AppError>>;
}
