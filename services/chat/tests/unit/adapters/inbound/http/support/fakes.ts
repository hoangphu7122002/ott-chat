import { notFound, ok, type AppError, type Result } from '@ott/kernel';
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
} from '@chat/application/ports.js';

/**
 * Hand-written in-memory fakes for this adapter's own tests — no mocking
 * library, no I/O. Kept local to the HTTP layer's tests rather than the
 * shared `tests/unit/fakes.ts` (that file is T1's, alongside the use-case
 * tests it backs); these only need to model the port contract, not every
 * nuance the use-case unit tests exercise.
 */
export class FakeConversationRepository implements ConversationRepository {
  private readonly byId = new Map<string, Conversation>();

  constructor(seed: Conversation[] = []) {
    for (const conversation of seed) this.byId.set(conversation.id, conversation);
  }

  async findById(id: string): Promise<Result<Conversation, AppError>> {
    const found = this.byId.get(id);
    return found === undefined ? err404() : ok(found);
  }

  async findDirectByKey(directKey: string): Promise<Result<Conversation | null, AppError>> {
    const found = [...this.byId.values()].find((c) => c.directKey === directKey);
    return ok(found ?? null);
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
    this.byId.set(id, conversation);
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
    this.byId.set(id, conversation);
    return ok(conversation);
  }

  async renameGroup(id: string, name: GroupName): Promise<Result<void, AppError>> {
    const found = this.byId.get(id);
    if (found === undefined) return err404();
    this.byId.set(id, { ...found, groupName: name });
    return ok(undefined);
  }

  async transferOwnership(id: string, newOwnerId: string): Promise<Result<void, AppError>> {
    const found = this.byId.get(id);
    if (found === undefined) return err404();
    this.byId.set(id, { ...found, ownerId: newOwnerId });
    return ok(undefined);
  }

  async listForUser(userId: string): Promise<Result<Conversation[], AppError>> {
    const ids = new Set(this.memberships?.get(userId) ?? []);
    return ok([...this.byId.values()].filter((c) => ids.has(c.id)));
  }

  /** Wired by `FakeMembershipRepository` so `listForUser` reflects real membership. */
  memberships: Map<string, Set<string>> | undefined;
}

export class FakeMembershipRepository implements MembershipRepository {
  private readonly rows = new Map<string, Membership>();

  constructor(private readonly conversations?: FakeConversationRepository) {
    if (conversations !== undefined) {
      conversations.memberships = new Map();
    }
  }

  private key(conversationId: string, userId: string): string {
    return `${conversationId}:${userId}`;
  }

  async find(conversationId: string, userId: string): Promise<Result<Membership | null, AppError>> {
    return ok(this.rows.get(this.key(conversationId, userId)) ?? null);
  }

  async listMembers(conversationId: string): Promise<Result<Membership[], AppError>> {
    return ok([...this.rows.values()].filter((m) => m.conversationId === conversationId));
  }

  async add(
    conversationId: string,
    userId: string,
    role: MemberRole,
    joinedAtSeq: number,
  ): Promise<Result<void, AppError>> {
    this.rows.set(this.key(conversationId, userId), {
      conversationId,
      userId,
      role,
      joinedAtSeq,
      deletedAt: null,
    });

    const forUser = this.conversations?.memberships?.get(userId) ?? new Set<string>();
    forUser.add(conversationId);
    this.conversations?.memberships?.set(userId, forUser);

    return ok(undefined);
  }

  async remove(conversationId: string, userId: string, now: Date): Promise<Result<void, AppError>> {
    const key = this.key(conversationId, userId);
    const found = this.rows.get(key);
    if (found !== undefined) this.rows.set(key, { ...found, deletedAt: now });
    this.conversations?.memberships?.get(userId)?.delete(conversationId);
    return ok(undefined);
  }
}

export class FakeMessageRepository implements MessageRepository {
  private readonly rows: Message[] = [];
  private seq = 0;

  async send(
    conversationId: string,
    senderId: string,
    kind: MessageKind,
    body: string,
    clientMsgId: string,
    now: Date,
  ): Promise<Result<Message, AppError>> {
    const existing = this.rows.find(
      (m) => m.conversationId === conversationId && m.clientMsgId === clientMsgId,
    );
    if (existing !== undefined) return ok(existing);

    this.seq += 1;
    const message: Message = {
      id: `msg-${this.seq}`,
      conversationId,
      senderId,
      kind,
      body,
      clientMsgId,
      seq: this.seq,
      createdAt: now,
      deletedAt: null,
    };
    this.rows.push(message);
    return ok(message);
  }

  async historyBefore(
    conversationId: string,
    beforeSeq: number | null,
    joinedAtSeq: number,
    limit: number,
  ): Promise<Result<Message[], AppError>> {
    const page = this.rows
      .filter((m) => m.conversationId === conversationId)
      .filter((m) => m.seq >= joinedAtSeq)
      .filter((m) => beforeSeq === null || m.seq < beforeSeq)
      .sort((a, b) => b.seq - a.seq)
      .slice(0, limit);
    return ok(page);
  }
}

const err404 = <T>(): Result<T, AppError> => ({ ok: false, error: notFound('conversation') });
