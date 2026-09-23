import type { AppError, Result } from '@ott/kernel';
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
