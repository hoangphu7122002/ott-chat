import type { AppError, Result } from '@ott/kernel';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import type { Connection } from '@chat/domain/connection.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { GroupName } from '@chat/domain/group-name.js';
import type { MemberRole } from '@chat/domain/member-role.js';
import type { Membership } from '@chat/domain/membership.js';
import type { Message } from '@chat/domain/message.js';
import type { MessageKind } from '@chat/domain/message-kind.js';

/** What a use case needs from wherever conversations are stored. */
export interface ConversationRepository {
  findById(id: string): Promise<Result<Conversation, AppError>>;

  /** `directKey` is `least(a,b):greatest(a,b)` — at most one row per pair, ever. */
  findDirectByKey(directKey: string): Promise<Result<Conversation | null, AppError>>;

  createDirect(id: string, directKey: string, now: Date): Promise<Result<Conversation, AppError>>;

  createGroup(
    id: string,
    name: GroupName,
    ownerId: string,
    now: Date,
  ): Promise<Result<Conversation, AppError>>;

  renameGroup(id: string, name: GroupName): Promise<Result<void, AppError>>;

  transferOwnership(id: string, newOwnerId: string): Promise<Result<void, AppError>>;

  /** Every conversation the given user currently belongs to (FR-2.2, FR-4.1). */
  listForUser(userId: string): Promise<Result<Conversation[], AppError>>;
}

/**
 * What a use case needs from wherever membership is stored. Chat owns this
 * table itself rather than learning about it from an event (D-49):
 * authorisation must never read eventually-consistent data.
 */
export interface MembershipRepository {
  find(conversationId: string, userId: string): Promise<Result<Membership | null, AppError>>;

  listMembers(conversationId: string): Promise<Result<Membership[], AppError>>;

  add(
    conversationId: string,
    userId: string,
    role: MemberRole,
    joinedAtSeq: number,
    now: Date,
  ): Promise<Result<void, AppError>>;

  /** A soft delete (FR-2.4, FR-2.5) — takes effect immediately, no replication lag. */
  remove(conversationId: string, userId: string, now: Date): Promise<Result<void, AppError>>;
}

/** What a use case needs from wherever messages are stored. */
export interface MessageRepository {
  /**
   * `send` is idempotent on `(conversationId, clientMsgId)`: a resend
   * returns the existing message with its original `seq`, rather than
   * creating a second one or failing (FR-3.8). The unique index already
   * exists in the schema.
   */
  send(
    conversationId: string,
    senderId: string,
    kind: MessageKind,
    body: string,
    clientMsgId: string,
    now: Date,
  ): Promise<Result<Message, AppError>>;

  /**
   * `historyBefore` reads backwards from a cursor: the page of messages with
   * `seq < beforeSeq` (or the newest page, when `beforeSeq` is `null`),
   * ordered newest first, at most `limit` items — never an offset (FR-3.2,
   * NFR-2). Never returns a message with `seq` below `joinedAtSeq`: a member
   * does not see what was said before they joined (FR-2.3).
   */
  historyBefore(
    conversationId: string,
    beforeSeq: number | null,
    joinedAtSeq: number,
    limit: number,
  ): Promise<Result<Message[], AppError>>;
}

/**
 * What a use case needs from wherever open WebSocket connections are kept
 * (GLOSSARY.md "Connection"). No vendor vocabulary: the port says
 * "connection", never "item", "table" or "partition key" — a use case must
 * not be able to tell what stores this.
 */
export interface ConnectionRepository {
  /** Records that `userId` now holds `connectionId`, opened at `now`. */
  register(userId: string, connectionId: string, now: Date): Promise<Result<void, AppError>>;

  /**
   * **Idempotent**: succeeds when the connection is already gone. API
   * Gateway does not promise to deliver `$disconnect` — it can arrive
   * twice, or never — so a caller must be able to call this any number of
   * times without it ever being an error.
   */
  forget(connectionId: string): Promise<Result<void, AppError>>;

  /**
   * Every connection currently held by any of `userIds`. **May return a
   * stale connection**: a client can vanish without telling anyone, so a
   * post to one of these can fail. The caller must treat that failure as
   * normal — forget the connection and carry on — never as an error worth
   * failing the send for.
   */
  listForUsers(userIds: readonly string[]): Promise<Result<Connection[], AppError>>;
}

/**
 * What a use case needs to push one already-committed message down one open
 * connection (release #4, T3 — fan-out). The wire envelope (`SocketFrame` in
 * `contract/api/socket.ts`) is an adapter's concern, never a use case's: this
 * port speaks in `Message`, the same domain type every other port here uses.
 *
 * Not defined by T0 — T3 adds it here because nothing before it needed to
 * post anywhere. T2 (`chat-ws`) and any later ticket implementing this
 * against API Gateway's Management API are building against this signature.
 */
export interface ConnectionPoster {
  /**
   * Best-effort, one connection. **A failed post is not an error** — see
   * `ConnectionRepository.listForUsers` above. The caller (`announceMessage`)
   * must forget the connection and carry on, never fail the send it is
   * announcing.
   */
  post(connectionId: string, message: Message): Promise<Result<void, AppError>>;
}

/**
 * What a use case needs to put one event on the bus (release #5, T0). Chat
 * does not know who cares that a message was sent or reacted to — that is
 * the coupling this port exists to remove: a use case publishes, and adding
 * a fourth consumer later is a queue and a subscription, never an edit here.
 *
 * **Best-effort, same contract as `ConnectionPoster.post` above, for the
 * same reason.** By the time a use case reaches this call, the fact being
 * published is already committed — a message is in the store, a reaction is
 * in the table. Publishing must never fail *that*: a caller must not let a
 * `publish` failure reach its own `Result`, the same way `sendMessage`
 * awaits `announceMessage` but never propagates what it returns. An event
 * that was never published is a notification nobody got — recoverable. Data
 * already lost by refusing to return `ok` for a write that already
 * succeeded is not.
 *
 * Nothing implements this yet — T1 wires an SNS adapter into the send path.
 */
export interface EventPublisher {
  publish(event: ChatEvent): Promise<Result<void, AppError>>;
}
