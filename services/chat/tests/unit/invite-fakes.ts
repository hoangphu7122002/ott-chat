import { createHash } from 'node:crypto';
import { appError, ErrorCode, err, fixedClock, ok, type AppError, type Result } from '@ott/kernel';
import type { GroupInviteRepository } from '@chat/application/ports.js';
import { inviteState, type GroupInvite } from '@chat/domain/group-invite.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';
import { FakeBlockChecker } from '@chat/tests/unit/people-fakes.js';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  FakeTransactionRunner,
  RecordingEventPublisher,
} from '@chat/tests/unit/fakes.js';

const sha256 = (token: string): string => createHash('sha256').update(token).digest('hex');

/**
 * In-memory invite store with the port's contract: at most one live invite per
 * group, tokens kept only as hashes, `consume` conditional on revoked / expired /
 * under `maxUses`. `lockByToken` is a plain read: the fake has no concurrency,
 * and the lock and the race are proved on Postgres (`group-invite-repository.test.ts`).
 */
export class FakeGroupInviteRepository implements GroupInviteRepository {
  readonly rows: { invite: GroupInvite; tokenHash: string }[] = [];
  /** Lets a test see that no raw token was ever stored. */
  storedHashes(): string[] {
    return this.rows.map((r) => r.tokenHash);
  }

  async replaceActive(
    invite: Omit<GroupInvite, 'useCount' | 'revokedAt'>,
    token: string,
    now: Date,
  ): Promise<Result<GroupInvite, AppError>> {
    for (const row of this.rows) {
      if (row.invite.conversationId === invite.conversationId && row.invite.revokedAt === null) {
        row.invite = { ...row.invite, revokedAt: now };
      }
    }
    const created: GroupInvite = { ...invite, useCount: 0, revokedAt: null };
    this.rows.push({ invite: created, tokenHash: sha256(token) });
    return ok(created);
  }

  async findLiveForGroup(conversationId: string): Promise<Result<GroupInvite | null, AppError>> {
    return ok(
      this.rows.find((r) => r.invite.conversationId === conversationId && r.invite.revokedAt === null)
        ?.invite ?? null,
    );
  }

  async revokeForGroup(conversationId: string, now: Date): Promise<Result<boolean, AppError>> {
    const live = this.rows.find(
      (r) => r.invite.conversationId === conversationId && r.invite.revokedAt === null,
    );
    if (live === undefined) return ok(false);
    live.invite = { ...live.invite, revokedAt: now };
    return ok(true);
  }

  async lockByToken(token: string): Promise<Result<GroupInvite | null, AppError>> {
    return ok(this.rows.find((r) => r.tokenHash === sha256(token))?.invite ?? null);
  }

  async consume(inviteId: string, now: Date): Promise<Result<boolean, AppError>> {
    const row = this.rows.find((r) => r.invite.id === inviteId);
    if (row === undefined || inviteState(row.invite, now) !== 'active') return ok(false);
    row.invite = { ...row.invite, useCount: row.invite.useCount + 1 };
    return ok(true);
  }
}

/** A repository that fails, to prove no token leaks through an error path. */
export class FailingGroupInviteRepository extends FakeGroupInviteRepository {
  override async lockByToken(): Promise<Result<GroupInvite | null, AppError>> {
    return err(appError(ErrorCode.Internal, 'lockByToken: database error'));
  }
}

export const OWNER = '00000000-0000-7000-8000-0000000000a1';
export const GROUP = '00000000-0000-7000-8000-0000000000c1';
export const NOW = new Date('2026-01-01T00:00:00Z');

export const groupOf = (overrides: Partial<Conversation> = {}): Conversation => ({
  id: GROUP,
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: 'Book club' },
  avatarUrl: null,
  ownerId: OWNER,
  createdAt: NOW,
  deletedAt: null,
  ...overrides,
});

export const memberOf = (userId: string, overrides: Partial<Membership> = {}): Membership => ({
  conversationId: GROUP,
  userId,
  role: { value: userId === OWNER ? 'owner' : 'member' },
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
  ...overrides,
});

/** Everything the invite use cases take, over the fakes, with the owner in the group. */
export const invitePorts = (
  options: {
    conversation?: Conversation;
    memberships?: Membership[];
    invites?: FakeGroupInviteRepository;
    blocks?: FakeBlockChecker;
    now?: Date;
  } = {},
) => {
  const conversations = new FakeConversationRepository([options.conversation ?? groupOf()]);
  const memberships = new FakeMembershipRepository(options.memberships ?? [memberOf(OWNER)]);
  const messages = new FakeMessageRepository();
  const invites = options.invites ?? new FakeGroupInviteRepository();
  const blocks = options.blocks ?? new FakeBlockChecker();
  const clock = fixedClock(options.now ?? NOW);
  return {
    conversations,
    memberships,
    messages,
    invites,
    blocks,
    events: new RecordingEventPublisher(),
    transaction: new FakeTransactionRunner({ conversations, memberships, messages, invites, blocks }),
    clock,
  };
};
