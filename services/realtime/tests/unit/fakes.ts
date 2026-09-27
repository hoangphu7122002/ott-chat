import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import type { MessageDto } from '@chat/contract/api/message.js';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import type {
  ConnectionPoster,
  ConnectionRepository,
  EventStore,
  Member,
  MembershipRepository,
  MessageRepository,
  ReactionRepository,
  ReactionRow,
} from '@realtime/application/ports.js';
import type { Connection } from '@realtime/domain/connection.js';

/** Hand-written in-memory fake — no mocking library, no I/O. */
export class FakeEventStore implements EventStore {
  private readonly claimed = new Set<string>();

  async claim(eventId: string, handler: string): Promise<Result<'claimed' | 'duplicate', AppError>> {
    const key = `${eventId}:${handler}`;
    if (this.claimed.has(key)) return ok('duplicate');
    this.claimed.add(key);
    return ok('claimed');
  }

  /** Test helper: how many distinct (eventId, handler) pairs were ever claimed. */
  get size(): number {
    return this.claimed.size;
  }
}

/** Models "every active member" — a soft-deleted one is invisible here too. */
export class FakeMembershipRepository implements MembershipRepository {
  private readonly membersByConversation = new Map<string, string[]>();
  private failing = false;

  constructor(seed: Record<string, string[]> = {}) {
    for (const [conversationId, userIds] of Object.entries(seed)) {
      this.membersByConversation.set(conversationId, [...userIds]);
    }
  }

  add(conversationId: string, userId: string): void {
    const existing = this.membersByConversation.get(conversationId) ?? [];
    this.membersByConversation.set(conversationId, [...existing, userId]);
  }

  remove(conversationId: string, userId: string): void {
    const existing = this.membersByConversation.get(conversationId) ?? [];
    this.membersByConversation.set(
      conversationId,
      existing.filter((id) => id !== userId),
    );
  }

  /** Makes `listMembers` answer with a failed `Result` from here on. */
  fail(): void {
    this.failing = true;
  }

  async listMembers(conversationId: string): Promise<Result<Member[], AppError>> {
    if (this.failing) return err(appError(ErrorCode.Internal, 'membership lookup failed'));
    const userIds = this.membersByConversation.get(conversationId) ?? [];
    return ok(userIds.map((userId) => ({ userId })));
  }
}

export class FakeMessageRepository implements MessageRepository {
  private readonly messages = new Map<string, MessageDto>();
  private failing = false;

  constructor(seed: MessageDto[] = []) {
    for (const message of seed) this.messages.set(message.id, message);
  }

  /** Makes `findById` answer with a failed `Result` from here on. */
  fail(): void {
    this.failing = true;
  }

  async findById(messageId: string): Promise<Result<MessageDto | null, AppError>> {
    if (this.failing) return err(appError(ErrorCode.Internal, 'message lookup failed'));
    return ok(this.messages.get(messageId) ?? null);
  }
}

export class FakeConnectionRepository implements ConnectionRepository {
  private readonly connections: Connection[] = [];
  private failing = false;
  readonly forgotten: string[] = [];

  constructor(seed: Connection[] = []) {
    this.connections.push(...seed);
  }

  /** Makes `listForUsers` answer with a failed `Result` from here on. */
  fail(): void {
    this.failing = true;
  }

  /**
   * ⚠️ **This fake cannot model one rule the adapter enforces**, and no
   * version of it can: the real query filters expired rows
   * (`attribute_not_exists(ttl) OR ttl > now`) because DynamoDB's own TTL
   * sweep is best-effort and lags for hours — but `Connection` (domain)
   * carries `userId`, `connectionId` and `connectedAt`, and no expiry. The
   * field the query filters on does not cross the port.
   *
   * So "a stale connection is not handed back" is provable **only** in
   * `tests/integration/connection-repository.test.ts`, never here. Noted
   * rather than silently missing — the #56 audit found three fakes that
   * disagreed with their adapter and were fixed; this is the one that cannot
   * be, and knowing which is which is the point of the audit.
   */
  async listForUsers(userIds: readonly string[]): Promise<Result<Connection[], AppError>> {
    if (this.failing) return err(appError(ErrorCode.Internal, 'connection lookup failed'));
    return ok(this.connections.filter((c) => userIds.includes(c.userId)));
  }

  async forget(connectionId: string): Promise<Result<void, AppError>> {
    this.forgotten.push(connectionId);
    const index = this.connections.findIndex((c) => c.connectionId === connectionId);
    if (index !== -1) this.connections.splice(index, 1);
    return ok(undefined);
  }
}

/** Posts to `failing`/`throwing` connection ids fail (as a `Result` or as a throw); everyone else succeeds. */
export class FakeConnectionPoster implements ConnectionPoster {
  readonly posted: { connectionId: string; frame: SocketFrame }[] = [];

  constructor(
    private readonly failing: ReadonlySet<string> = new Set(),
    private readonly throwing: ReadonlySet<string> = new Set(),
  ) {}

  async post(connectionId: string, frame: SocketFrame): Promise<Result<void, AppError>> {
    if (this.throwing.has(connectionId)) throw new Error('poster threw');
    this.posted.push({ connectionId, frame });
    if (this.failing.has(connectionId)) return err(appError(ErrorCode.Internal, 'stale connection'));
    return ok(undefined);
  }
}

/** Hand-written in-memory fake of `chat.reactions`, read raw (release #7). */
export class FakeReactionRepository implements ReactionRepository {
  private readonly rows = new Map<string, ReactionRow[]>();
  private failing = false;

  constructor(seed: Record<string, ReactionRow[]> = {}) {
    for (const [messageId, rows] of Object.entries(seed)) this.rows.set(messageId, [...rows]);
  }

  /** Makes `listForMessage` answer with a failed `Result` from here on. */
  fail(): void {
    this.failing = true;
  }

  async listForMessage(messageId: string): Promise<Result<ReactionRow[], AppError>> {
    if (this.failing) return err(appError(ErrorCode.Internal, 'reaction lookup failed'));
    return ok(this.rows.get(messageId) ?? []);
  }
}
