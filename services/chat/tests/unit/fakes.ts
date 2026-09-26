import { err, notFound, ok, uuidv7, type AppError, type Result } from '@ott/kernel';
import type { Conversation } from '@chat/domain/conversation.js';
import type { GroupName } from '@chat/domain/group-name.js';
import type { MemberRole } from '@chat/domain/member-role.js';
import type { Membership } from '@chat/domain/membership.js';
import type { Message } from '@chat/domain/message.js';
import type { MessageKind } from '@chat/domain/message-kind.js';
import type {
  ConversationRepository,
  MembershipRepository,
  MessageRepository,
  ReactionRepository,
} from '@chat/application/ports.js';

const notFoundResult = <T>(): Result<T, AppError> => err(notFound('conversation'));

/**
 * Hand-written in-memory fake — no mocking library, no I/O.
 *
 * `listForUser` is what the real store answers with a join against
 * `chat.membership`; this fake has no such join, so a test seeds the
 * membership it wants visible with `seedMember` rather than this class
 * inferring it from calls made to a *different* fake (`FakeMembershipRepository`).
 */
export class FakeConversationRepository implements ConversationRepository {
  private readonly conversations = new Map<string, Conversation>();
  private readonly membersByConversation = new Map<string, Set<string>>();

  constructor(seed: Conversation[] = []) {
    for (const conversation of seed) this.conversations.set(conversation.id, conversation);
  }

  seedMember(conversationId: string, userId: string): void {
    const members = this.membersByConversation.get(conversationId) ?? new Set<string>();
    members.add(userId);
    this.membersByConversation.set(conversationId, members);
  }

  async findById(id: string): Promise<Result<Conversation, AppError>> {
    const conversation = this.conversations.get(id);
    return conversation === undefined ? notFoundResult() : ok(conversation);
  }

  async findDirectByKey(directKey: string): Promise<Result<Conversation | null, AppError>> {
    const match = [...this.conversations.values()].find((c) => c.directKey === directKey);
    return ok(match ?? null);
  }

  async createDirect(id: string, directKey: string, now: Date): Promise<Result<Conversation, AppError>> {
    const conversation: Conversation = {
      id,
      kind: { value: 'direct' },
      directKey,
      groupName: null,
      ownerId: null,
      createdAt: now,
      deletedAt: null,
    };
    this.conversations.set(id, conversation);
    return ok(conversation);
  }

  async createGroup(
    id: string,
    name: GroupName,
    ownerId: string,
    now: Date,
  ): Promise<Result<Conversation, AppError>> {
    const conversation: Conversation = {
      id,
      kind: { value: 'group' },
      directKey: null,
      groupName: name,
      ownerId,
      createdAt: now,
      deletedAt: null,
    };
    this.conversations.set(id, conversation);
    return ok(conversation);
  }

  async renameGroup(id: string, name: GroupName): Promise<Result<void, AppError>> {
    const conversation = this.conversations.get(id);
    if (conversation === undefined) return notFoundResult();
    this.conversations.set(id, { ...conversation, groupName: name });
    return ok(undefined);
  }

  async transferOwnership(id: string, newOwnerId: string): Promise<Result<void, AppError>> {
    const conversation = this.conversations.get(id);
    if (conversation === undefined) return notFoundResult();
    this.conversations.set(id, { ...conversation, ownerId: newOwnerId });
    return ok(undefined);
  }

  async listForUser(userId: string): Promise<Result<Conversation[], AppError>> {
    const ids = [...this.membersByConversation.entries()]
      .filter(([, members]) => members.has(userId))
      .map(([conversationId]) => conversationId);
    const conversations = ids
      .map((id) => this.conversations.get(id))
      .filter((c): c is Conversation => c !== undefined);
    return ok(conversations);
  }
}

/** Hand-written in-memory fake modelling the soft-delete-is-immediate contract. */
export class FakeMembershipRepository implements MembershipRepository {
  private readonly memberships = new Map<string, Membership>();

  constructor(seed: Membership[] = []) {
    for (const membership of seed) {
      this.memberships.set(this.key(membership.conversationId, membership.userId), membership);
    }
  }

  private key(conversationId: string, userId: string): string {
    return `${conversationId}:${userId}`;
  }

  async find(conversationId: string, userId: string): Promise<Result<Membership | null, AppError>> {
    return ok(this.memberships.get(this.key(conversationId, userId)) ?? null);
  }

  async listMembers(conversationId: string): Promise<Result<Membership[], AppError>> {
    return ok([...this.memberships.values()].filter((m) => m.conversationId === conversationId));
  }

  async add(
    conversationId: string,
    userId: string,
    role: MemberRole,
    joinedAtSeq: number,
    now: Date,
  ): Promise<Result<void, AppError>> {
    // `now` has nowhere to go: `Membership` carries no `createdAt` — kept only
    // to satisfy the port signature the real store also implements.
    void now;
    const key = this.key(conversationId, userId);
    const existing = this.memberships.get(key);
    if (existing === undefined) {
      this.memberships.set(key, { conversationId, userId, role, joinedAtSeq, deletedAt: null });
    } else if (existing.deletedAt !== null) {
      this.memberships.set(key, { ...existing, role, joinedAtSeq, deletedAt: null });
    }
    return ok(undefined);
  }

  async remove(conversationId: string, userId: string, now: Date): Promise<Result<void, AppError>> {
    const key = this.key(conversationId, userId);
    const existing = this.memberships.get(key);
    if (existing !== undefined && existing.deletedAt === null) {
      this.memberships.set(key, { ...existing, deletedAt: now });
    }
    return ok(undefined);
  }
}

/** Hand-written in-memory fake modelling the send-is-idempotent, history-is-a-cursor contracts. */
export class FakeMessageRepository implements MessageRepository {
  private readonly messages: Message[] = [];

  constructor(seed: Message[] = []) {
    this.messages.push(...seed);
  }

  private headSeq(conversationId: string): number {
    return this.messages
      .filter((m) => m.conversationId === conversationId)
      .reduce((max, m) => Math.max(max, m.seq), 0);
  }

  async send(
    conversationId: string,
    senderId: string,
    kind: MessageKind,
    body: string,
    clientMsgId: string,
    now: Date,
  ): Promise<Result<Message, AppError>> {
    const existing = this.messages.find(
      (m) => m.conversationId === conversationId && m.clientMsgId === clientMsgId,
    );
    if (existing !== undefined) return ok(existing);

    const message: Message = {
      id: uuidv7(),
      conversationId,
      senderId,
      kind,
      body,
      clientMsgId,
      seq: this.headSeq(conversationId) + 1,
      createdAt: now,
      deletedAt: null,
      retractedAt: null,
      retractedBy: null,
      retractedReason: null,
    };
    this.messages.push(message);
    return ok(message);
  }

  async findById(messageId: string): Promise<Result<Message, AppError>> {
    const message = this.messages.find((m) => m.id === messageId);
    return message === undefined ? err(notFound('message')) : ok(message);
  }

  /**
   * Models the real repository's idempotency, which is the part a test can get
   * wrong by accident: a second retraction leaves the first one's `retractedBy`
   * and reason alone rather than overwriting them.
   */
  async retract(
    messageId: string,
    retractedBy: string | null,
    reason: string | null,
    now: Date,
  ): Promise<Result<Message, AppError>> {
    const index = this.messages.findIndex((m) => m.id === messageId);
    if (index === -1) return err(notFound('message'));

    const existing = this.messages[index] as Message;
    if (existing.retractedAt !== null) return ok(existing);

    const retracted: Message = {
      ...existing,
      retractedAt: now,
      retractedBy,
      retractedReason: reason,
    };
    this.messages[index] = retracted;
    return ok(retracted);
  }

  async historyBefore(
    conversationId: string,
    beforeSeq: number | null,
    joinedAtSeq: number,
    limit: number,
  ): Promise<Result<Message[], AppError>> {
    const page = this.messages
      .filter((m) => m.conversationId === conversationId)
      .filter((m) => m.seq >= joinedAtSeq)
      .filter((m) => beforeSeq === null || m.seq < beforeSeq)
      .sort((a, b) => b.seq - a.seq)
      .slice(0, limit);
    return ok(page);
  }
}

/**
 * Hand-written in-memory fake modelling the one contract that matters:
 * `(messageId, userId)` is the key, so `set` twice for the same pair is an
 * update, never a second row (D-105) — the same thing the real repository's
 * integration test proves against Postgres with one `upsert` statement.
 */
export class FakeReactionRepository implements ReactionRepository {
  /** Keyed on `${messageId}:${userId}` — one entry per person per message. */
  private readonly rows = new Map<string, { code: string }>();

  private key(messageId: string, userId: string): string {
    return `${messageId}:${userId}`;
  }

  async set(messageId: string, userId: string, code: string, now: Date): Promise<Result<void, AppError>> {
    void now; // nowhere to go: this fake keeps no timestamp, same as `MembershipRepository.add` above
    this.rows.set(this.key(messageId, userId), { code });
    return ok(undefined);
  }

  async remove(messageId: string, userId: string): Promise<Result<void, AppError>> {
    this.rows.delete(this.key(messageId, userId));
    return ok(undefined);
  }

  async summarise(
    messageIds: readonly string[],
    callerId: string,
  ): Promise<Result<Map<string, { code: string; count: number; mine: boolean }[]>, AppError>> {
    const result = new Map<string, { code: string; count: number; mine: boolean }[]>();

    for (const messageId of messageIds) {
      const prefix = `${messageId}:`;
      const byCode = new Map<string, { count: number; mine: boolean }>();

      for (const [key, { code }] of this.rows.entries()) {
        if (!key.startsWith(prefix)) continue;
        const userId = key.slice(prefix.length);
        const existing = byCode.get(code) ?? { count: 0, mine: false };
        byCode.set(code, { count: existing.count + 1, mine: existing.mine || userId === callerId });
      }

      if (byCode.size > 0) {
        result.set(
          messageId,
          [...byCode.entries()].map(([code, { count, mine }]) => ({ code, count, mine })),
        );
      }
    }

    return ok(result);
  }
}
