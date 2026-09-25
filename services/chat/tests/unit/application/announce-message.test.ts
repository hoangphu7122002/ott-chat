import { appError, err, ErrorCode, isErr, isOk, ok, type AppError, type Result } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { announceMessage } from '@chat/application/announce-message.js';
import type {
  ConnectionPoster,
  ConnectionRepository,
  MembershipRepository,
} from '@chat/application/ports.js';
import type { Connection } from '@chat/domain/connection.js';
import type { MemberRole } from '@chat/domain/member-role.js';
import type { Membership } from '@chat/domain/membership.js';
import type { Message } from '@chat/domain/message.js';

/**
 * Local, hand-written fakes — deliberately **not** added to the shared
 * `tests/unit/fakes.ts` (out of this ticket's file scope; see the PR).
 */
class FakeMembershipRepository implements MembershipRepository {
  private readonly memberships = new Map<string, Membership>();
  private failing = false;

  constructor(seed: Membership[] = []) {
    for (const membership of seed)
      this.memberships.set(this.key(membership.conversationId, membership.userId), membership);
  }

  private key(conversationId: string, userId: string): string {
    return `${conversationId}:${userId}`;
  }

  async find(conversationId: string, userId: string): Promise<Result<Membership | null, AppError>> {
    return ok(this.memberships.get(this.key(conversationId, userId)) ?? null);
  }

  /** Mirrors the real store: a soft-deleted membership is invisible here too. */
  async listMembers(conversationId: string): Promise<Result<Membership[], AppError>> {
    if (this.failing) return err(appError(ErrorCode.Internal, 'membership lookup failed'));
    return ok(
      [...this.memberships.values()].filter(
        (m) => m.conversationId === conversationId && m.deletedAt === null,
      ),
    );
  }

  /** Makes `listMembers` answer with a failed `Result` from here on. */
  fail(): void {
    this.failing = true;
  }

  async add(
    conversationId: string,
    userId: string,
    role: MemberRole,
    joinedAtSeq: number,
  ): Promise<Result<void, AppError>> {
    this.memberships.set(this.key(conversationId, userId), {
      conversationId,
      userId,
      role,
      joinedAtSeq,
      deletedAt: null,
    });
    return ok(undefined);
  }

  async remove(conversationId: string, userId: string, now: Date): Promise<Result<void, AppError>> {
    const key = this.key(conversationId, userId);
    const existing = this.memberships.get(key);
    if (existing !== undefined) this.memberships.set(key, { ...existing, deletedAt: now });
    return ok(undefined);
  }
}

class FakeConnectionRepository implements ConnectionRepository {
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

  async register(userId: string, connectionId: string, now: Date): Promise<Result<void, AppError>> {
    this.connections.push({ userId, connectionId, connectedAt: now });
    return ok(undefined);
  }

  async forget(connectionId: string): Promise<Result<void, AppError>> {
    this.forgotten.push(connectionId);
    const index = this.connections.findIndex((c) => c.connectionId === connectionId);
    if (index !== -1) this.connections.splice(index, 1);
    return ok(undefined);
  }

  async listForUsers(userIds: readonly string[]): Promise<Result<Connection[], AppError>> {
    if (this.failing) return err(appError(ErrorCode.Internal, 'connection lookup failed'));
    return ok(this.connections.filter((c) => userIds.includes(c.userId)));
  }
}

/** Posts to `failing`/`throwing` connection ids fail (as a `Result` or as a throw); everyone else succeeds. */
class FakeConnectionPoster implements ConnectionPoster {
  readonly posted: { connectionId: string; message: Message }[] = [];

  constructor(
    private readonly failing: ReadonlySet<string> = new Set(),
    private readonly throwing: ReadonlySet<string> = new Set(),
  ) {}

  async post(connectionId: string, message: Message): Promise<Result<void, AppError>> {
    if (this.throwing.has(connectionId)) throw new Error('poster threw');
    this.posted.push({ connectionId, message });
    if (this.failing.has(connectionId)) return err(appError(ErrorCode.Internal, 'stale connection'));
    return ok(undefined);
  }
}

const NOW = new Date('2026-01-01T00:00:00Z');

const message: Message = {
  id: 'msg-1',
  conversationId: 'conv-1',
  senderId: 'user-1',
  kind: { value: 'text' },
  body: 'hi',
  clientMsgId: 'client-1',
  seq: 5,
  createdAt: NOW,
  deletedAt: null,
};

const memberRole: MemberRole = { value: 'member' };

describe('announceMessage', () => {
  it('reaches a member who joined after this message — membership is read fresh, not filtered by seq', async () => {
    const memberships = new FakeMembershipRepository();
    await memberships.add('conv-1', 'late-joiner', memberRole, message.seq + 10);
    const connections = new FakeConnectionRepository([
      { userId: 'late-joiner', connectionId: 'conn-late', connectedAt: NOW },
    ]);
    const poster = new FakeConnectionPoster();

    const result = await announceMessage(
      { memberships, connections, poster },
      { conversationId: 'conv-1', message },
    );

    expect(isOk(result)).toBe(true);
    expect(poster.posted.map((p) => p.connectionId)).toContain('conn-late');
  });

  it('a removed member receives nothing (FR-2.4)', async () => {
    const memberships = new FakeMembershipRepository();
    await memberships.add('conv-1', 'removed-user', memberRole, 1);
    await memberships.remove('conv-1', 'removed-user', NOW);
    const connections = new FakeConnectionRepository([
      { userId: 'removed-user', connectionId: 'conn-removed', connectedAt: NOW },
    ]);
    const poster = new FakeConnectionPoster();

    await announceMessage({ memberships, connections, poster }, { conversationId: 'conv-1', message });

    expect(poster.posted).toHaveLength(0);
  });

  it("the sender's other devices receive it too (FR-9.1)", async () => {
    const memberships = new FakeMembershipRepository();
    await memberships.add('conv-1', 'user-1', memberRole, 1);
    const connections = new FakeConnectionRepository([
      { userId: 'user-1', connectionId: 'conn-phone', connectedAt: NOW },
      { userId: 'user-1', connectionId: 'conn-laptop', connectedAt: NOW },
    ]);
    const poster = new FakeConnectionPoster();

    await announceMessage({ memberships, connections, poster }, { conversationId: 'conv-1', message });

    const posted = poster.posted.map((p) => p.connectionId).sort();
    expect(posted).toEqual(['conn-laptop', 'conn-phone']);
  });

  it('a failed post is not an error — the stale connection is forgotten, and posting to everyone else still happens', async () => {
    const memberships = new FakeMembershipRepository();
    await memberships.add('conv-1', 'user-1', memberRole, 1);
    await memberships.add('conv-1', 'user-2', memberRole, 1);
    const connections = new FakeConnectionRepository([
      { userId: 'user-1', connectionId: 'conn-stale', connectedAt: NOW },
      { userId: 'user-2', connectionId: 'conn-live', connectedAt: NOW },
    ]);
    const poster = new FakeConnectionPoster(new Set(['conn-stale']));

    const result = await announceMessage(
      { memberships, connections, poster },
      { conversationId: 'conv-1', message },
    );

    expect(isOk(result)).toBe(true);
    expect(connections.forgotten).toEqual(['conn-stale']);
    expect(poster.posted.map((p) => p.connectionId)).toContain('conn-live');
  });

  it('a poster that throws is treated the same as a failed post — forgotten, not surfaced', async () => {
    const memberships = new FakeMembershipRepository();
    await memberships.add('conv-1', 'user-1', memberRole, 1);
    const connections = new FakeConnectionRepository([
      { userId: 'user-1', connectionId: 'conn-broken', connectedAt: NOW },
    ]);
    const poster = new FakeConnectionPoster(new Set(), new Set(['conn-broken']));

    const result = await announceMessage(
      { memberships, connections, poster },
      { conversationId: 'conv-1', message },
    );

    expect(isOk(result)).toBe(true);
    expect(connections.forgotten).toEqual(['conn-broken']);
  });

  it("propagates a failure to read who to tell — this function's own Result never masks a membership lookup failure", async () => {
    const memberships = new FakeMembershipRepository();
    memberships.fail();
    const connections = new FakeConnectionRepository();
    const poster = new FakeConnectionPoster();

    const result = await announceMessage(
      { memberships, connections, poster },
      { conversationId: 'conv-1', message },
    );

    expect(isErr(result)).toBe(true);
    expect(poster.posted).toHaveLength(0);
  });

  it("propagates a failure to read who to tell — this function's own Result never masks a connection lookup failure", async () => {
    const memberships = new FakeMembershipRepository();
    await memberships.add('conv-1', 'user-1', memberRole, 1);
    const connections = new FakeConnectionRepository();
    connections.fail();
    const poster = new FakeConnectionPoster();

    const result = await announceMessage(
      { memberships, connections, poster },
      { conversationId: 'conv-1', message },
    );

    expect(isErr(result)).toBe(true);
    expect(poster.posted).toHaveLength(0);
  });
});
