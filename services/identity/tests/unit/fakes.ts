import { appError, err, ErrorCode, notFound, ok, type AppError, type Result } from '@ott/kernel';
import {
  applyStepReport,
  redrive,
  type AccountDeletion,
  type DeletionStep,
} from '@identity/domain/account-deletion.js';
import type { AdminAccount } from '@identity/domain/admin-account.js';
import { checkRevocation, type AdminEntry, type AdminGrant } from '@identity/domain/admin-roster.js';
import type { Block } from '@identity/domain/block.js';
import { isLive, type FriendRequest } from '@identity/domain/friend-request.js';
import type { Profile } from '@identity/domain/profile.js';
import type {
  AccountDeletionRepository,
  AdminAccountRepository,
  AdminDirectory,
  AvatarStorage,
  BlockRepository,
  DeletionRequest,
  FriendRequestRepository,
  FriendRequestResponse,
  PersonSuggestion,
  ProfileRepository,
} from '@identity/application/ports.js';

/** Hand-written in-memory fake — no mocking library, no I/O. */
export class FakeProfileRepository implements ProfileRepository {
  private readonly profiles = new Map<string, Profile>();

  constructor(seed: Profile[] = []) {
    for (const profile of seed) this.profiles.set(profile.id, profile);
  }

  async findById(id: string): Promise<Result<Profile, AppError>> {
    const profile = this.profiles.get(id);
    return profile === undefined ? notFoundResult() : ok(profile);
  }

  async findByEmailOrName(query: string, limit: number): Promise<Result<Profile[], AppError>> {
    const needle = query.trim().toLowerCase();
    const matches = [...this.profiles.values()].filter(
      (p) => p.email.value.includes(needle) || p.displayName.value.toLowerCase().includes(needle),
    );
    return ok(matches.slice(0, limit));
  }

  async findByIds(ids: readonly string[]): Promise<Result<Profile[], AppError>> {
    return ok(
      ids.flatMap((id) => {
        const profile = this.profiles.get(id);
        return profile === undefined || profile.deletedAt !== null ? [] : [profile];
      }),
    );
  }

  async updateAvatar(id: string, avatar: { url: string | null }): Promise<Result<void, AppError>> {
    const profile = this.profiles.get(id);
    if (profile === undefined) return notFoundResult();
    this.profiles.set(id, { ...profile, avatarUrl: avatar.url });
    return ok(undefined);
  }

  async updateDisplayName(id: string, name: Profile['displayName']): Promise<Result<void, AppError>> {
    const profile = this.profiles.get(id);
    if (profile === undefined) return notFoundResult();
    this.profiles.set(id, { ...profile, displayName: name });
    return ok(undefined);
  }
}

const notFoundResult = <T>(): Result<T, AppError> => err(notFound('profile'));

/**
 * In-memory friend requests, modelling the port's invariant: at most one live
 * (pending or accepted, not deleted) row per unordered pair — `create`
 * answers CONFLICT exactly where the partial unique index would.
 */
export class FakeFriendRequestRepository implements FriendRequestRepository {
  readonly rows: FriendRequest[] = [];

  private between(a: string, b: string): (r: FriendRequest) => boolean {
    return (r) => (r.fromUserId === a && r.toUserId === b) || (r.fromUserId === b && r.toUserId === a);
  }

  private replace(next: FriendRequest): void {
    const index = this.rows.findIndex((r) => r.id === next.id);
    this.rows[index] = next;
  }

  async findById(id: string): Promise<Result<FriendRequest | null, AppError>> {
    return ok(this.rows.find((r) => r.id === id && r.deletedAt === null) ?? null);
  }

  async findLiveBetween(a: string, b: string): Promise<Result<FriendRequest | null, AppError>> {
    return ok(this.rows.find((r) => this.between(a, b)(r) && isLive(r)) ?? null);
  }

  async create(
    id: string,
    fromUserId: string,
    toUserId: string,
    now: Date,
  ): Promise<Result<FriendRequest, AppError>> {
    if (this.rows.some((r) => this.between(fromUserId, toUserId)(r) && isLive(r))) {
      return err(appError(ErrorCode.Conflict, 'live row exists'));
    }
    const row: FriendRequest = {
      id,
      fromUserId,
      toUserId,
      status: 'pending',
      createdAt: now,
      respondedAt: null,
      deletedAt: null,
    };
    this.rows.push(row);
    return ok(row);
  }

  async respond(
    id: string,
    status: FriendRequestResponse,
    now: Date,
  ): Promise<Result<FriendRequest | null, AppError>> {
    const row = this.rows.find((r) => r.id === id && r.deletedAt === null && r.status === 'pending');
    if (row === undefined) return ok(null);
    const next = { ...row, status, respondedAt: now };
    this.replace(next);
    return ok(next);
  }

  async endBetween(a: string, b: string, now: Date): Promise<Result<void, AppError>> {
    for (const row of this.rows.filter((r) => this.between(a, b)(r) && isLive(r))) {
      this.replace({ ...row, deletedAt: now });
    }
    return ok(undefined);
  }

  async listPending(
    userId: string,
    direction: 'incoming' | 'outgoing',
  ): Promise<Result<FriendRequest[], AppError>> {
    return ok(
      this.rows
        .filter(
          (r) =>
            r.deletedAt === null &&
            r.status === 'pending' &&
            (direction === 'incoming' ? r.toUserId : r.fromUserId) === userId,
        )
        .reverse(),
    );
  }

  async listFriends(userId: string): Promise<Result<FriendRequest[], AppError>> {
    return ok(
      this.rows.filter(
        (r) =>
          r.deletedAt === null &&
          r.status === 'accepted' &&
          (r.fromUserId === userId || r.toUserId === userId),
      ),
    );
  }

  /**
   * Friends of friends from the rows alone: it models the repository's ranking
   * and its friend / pending exclusions, but cannot see blocks or deleted
   * profiles (other stores). Those are the real query's, proved by the
   * integration test; the use case drops deleted profiles itself.
   */
  async suggestByMutualFriends(userId: string, limit: number): Promise<Result<PersonSuggestion[], AppError>> {
    const live = this.rows.filter((r) => r.deletedAt === null);
    const other = (r: FriendRequest, id: string): string => (r.fromUserId === id ? r.toUserId : r.fromUserId);
    const involving = (id: string, statuses: readonly string[]) =>
      live.filter((r) => (r.fromUserId === id || r.toUserId === id) && statuses.includes(r.status));
    const excluded = new Set([
      userId,
      ...involving(userId, ['pending', 'accepted']).map((r) => other(r, userId)),
    ]);
    const mutual = new Map<string, number>();
    for (const friend of involving(userId, ['accepted']).map((r) => other(r, userId))) {
      for (const candidate of involving(friend, ['accepted']).map((r) => other(r, friend))) {
        if (!excluded.has(candidate)) mutual.set(candidate, (mutual.get(candidate) ?? 0) + 1);
      }
    }
    return ok(
      [...mutual.entries()]
        .map(([id, mutualCount]) => ({ userId: id, mutualCount }))
        .sort((a, b) => b.mutualCount - a.mutualCount || a.userId.localeCompare(b.userId))
        .slice(0, limit),
    );
  }
}

/** In-memory blocks: one row per directed pair, soft-deleted on unblock and revived on a re-block. */
export class FakeBlockRepository implements BlockRepository {
  private readonly rows = new Map<string, Block & { deletedAt: Date | null }>();

  async block(blockerId: string, blockedId: string, now: Date): Promise<Result<void, AppError>> {
    const key = `${blockerId}:${blockedId}`;
    const existing = this.rows.get(key);
    if (existing === undefined || existing.deletedAt !== null) {
      this.rows.set(key, { blockerId, blockedId, createdAt: now, deletedAt: null });
    }
    return ok(undefined);
  }

  async unblock(blockerId: string, blockedId: string, now: Date): Promise<Result<void, AppError>> {
    const key = `${blockerId}:${blockedId}`;
    const existing = this.rows.get(key);
    if (existing !== undefined && existing.deletedAt === null)
      this.rows.set(key, { ...existing, deletedAt: now });
    return ok(undefined);
  }

  async has(blockerId: string, blockedId: string): Promise<Result<boolean, AppError>> {
    const row = this.rows.get(`${blockerId}:${blockedId}`);
    return ok(row !== undefined && row.deletedAt === null);
  }

  async existsBetween(a: string, b: string): Promise<Result<boolean, AppError>> {
    const ab = await this.has(a, b);
    const ba = await this.has(b, a);
    return ok((ab.ok && ab.value) || (ba.ok && ba.value));
  }

  async list(blockerId: string): Promise<Result<Block[], AppError>> {
    return ok(
      [...this.rows.values()]
        .filter((r) => r.blockerId === blockerId && r.deletedAt === null)
        .map(({ blockerId: by, blockedId, createdAt }) => ({ blockerId: by, blockedId, createdAt }))
        .reverse(),
    );
  }
}

/** An in-memory `AvatarStorage`: `objects` is what S3 holds, `presigned` what was signed. */
export class FakeAvatarStorage implements AvatarStorage {
  readonly objects = new Map<string, { contentType: string; sizeBytes: number }>();
  readonly presigned: { key: string; contentType: string; maxBytes: number; expiresSeconds: number }[] = [];
  headCalls = 0;

  async presignUpload(
    key: string,
    contentType: string,
    maxBytes: number,
    expiresSeconds: number,
  ): Promise<Result<{ url: string; fields: Record<string, string> }, AppError>> {
    this.presigned.push({ key, contentType, maxBytes, expiresSeconds });
    return ok({ url: 'https://s3.test/ott-media', fields: { key, 'Content-Type': contentType } });
  }

  async head(key: string): Promise<Result<{ contentType: string; sizeBytes: number } | null, AppError>> {
    this.headCalls += 1;
    return ok(this.objects.get(key) ?? null);
  }

  publicUrl(key: string): string {
    return `https://cdn.test/${key}`;
  }
}

/**
 * Admins are whoever was seeded; `failWith` makes every lookup fail. Models the
 * port's contract for D-154: `grant` finds an account by email among `accounts`
 * (NOT_FOUND otherwise, never creating one), is idempotent for a live admin and
 * revives a revoked one; `revoke` applies the domain's `checkRevocation`.
 * `audit` records what the store would write to `identity.admin_audit`.
 */
export class FakeAdminDirectory implements AdminDirectory {
  readonly audit: { action: 'grant' | 'revoke'; actorId: string; targetId: string }[] = [];
  private readonly live: string[];

  constructor(
    adminIds: readonly string[] = [],
    private readonly failWith?: AppError,
    private readonly accounts: readonly { id: string; email: string }[] = [],
  ) {
    this.live = [...adminIds];
  }

  private entry(id: string): AdminEntry {
    const email = this.accounts.find((a) => a.id === id)?.email ?? `${id}@example.com`;
    return {
      userId: id,
      email,
      displayName: id,
      since: new Date('2026-01-01T00:00:00.000Z'),
      grantedByEmail: null,
    };
  }

  async isAdmin(userId: string): Promise<Result<boolean, AppError>> {
    if (this.failWith !== undefined) return err(this.failWith);
    return ok(this.live.includes(userId));
  }

  async list(): Promise<Result<AdminEntry[], AppError>> {
    if (this.failWith !== undefined) return err(this.failWith);
    return ok(this.live.map((id) => this.entry(id)));
  }

  async grant(actorId: string, email: string): Promise<Result<AdminGrant, AppError>> {
    if (this.failWith !== undefined) return err(this.failWith);
    const account = this.accounts.find((a) => a.email.toLowerCase() === email);
    if (account === undefined) return err(notFound('account'));
    if (this.live.includes(account.id)) return ok({ admin: this.entry(account.id), alreadyAdmin: true });
    this.live.push(account.id);
    this.audit.push({ action: 'grant', actorId, targetId: account.id });
    return ok({ admin: this.entry(account.id), alreadyAdmin: false });
  }

  async revoke(actorId: string, targetId: string): Promise<Result<void, AppError>> {
    if (this.failWith !== undefined) return err(this.failWith);
    const allowed = checkRevocation({ actorId, targetId, liveAdminIds: this.live });
    if (!allowed.ok) return allowed;
    this.live.splice(this.live.indexOf(targetId), 1);
    this.audit.push({ action: 'revoke', actorId, targetId });
    return ok(undefined);
  }
}

/** In-memory admin accounts; records every lock and unlock it is asked to perform. */
export class FakeAdminAccountRepository implements AdminAccountRepository {
  readonly audit: { action: 'lock' | 'unlock'; actorId: string; targetId: string; reason: string | null }[] =
    [];
  lastList: { q: string | null; limit: number; cursor: string | null } | undefined;

  constructor(private readonly accounts: AdminAccount[] = []) {}

  async list(q: string | null, limit: number, cursor: string | null) {
    this.lastList = { q, limit, cursor };
    return ok({ items: this.accounts.slice(0, limit), nextCursor: null });
  }

  async find(userId: string): Promise<Result<AdminAccount | null, AppError>> {
    return ok(this.accounts.find((a) => a.userId === userId) ?? null);
  }

  async lock(actorId: string, targetId: string, reason: string | null): Promise<Result<void, AppError>> {
    this.audit.push({ action: 'lock', actorId, targetId, reason });
    return ok(undefined);
  }

  async unlock(actorId: string, targetId: string): Promise<Result<void, AppError>> {
    this.audit.push({ action: 'unlock', actorId, targetId, reason: null });
    return ok(undefined);
  }
}

/**
 * The deletion saga's store, in memory, modelling the port's contract:
 * `request` is idempotent (a saga row, once made, is returned as it is) and
 * `redrive` re-sends `AccountDeleted` for an unfinished one; `recordStep`
 * applies the domain's rules; `complete` removes the "sign-in" (`signInsRemoved`).
 * `events` counts what the outbox would hold.
 */
export class FakeAccountDeletionRepository implements AccountDeletionRepository {
  readonly sagas = new Map<string, AccountDeletion>();
  readonly events: string[] = [];
  readonly audits: { actorId: string; targetId: string; reason: string | null }[] = [];
  readonly signInsRemoved: string[] = [];
  failWith: AppError | undefined;

  constructor(private readonly knownUsers: readonly string[] | undefined = undefined) {}

  async request(input: DeletionRequest): Promise<Result<AccountDeletion, AppError>> {
    if (this.failWith !== undefined) return err(this.failWith);
    if (this.knownUsers !== undefined && !this.knownUsers.includes(input.targetId)) {
      return err(notFound('user'));
    }
    const existing = this.sagas.get(input.targetId);
    if (input.auditedActorId !== null) {
      this.audits.push({ actorId: input.auditedActorId, targetId: input.targetId, reason: input.reason });
    }
    if (existing !== undefined) {
      if (!input.redrive || existing.status === 'completed') return ok(existing);
      const driven = redrive(existing);
      this.sagas.set(input.targetId, driven);
      this.events.push(input.targetId);
      return ok(driven);
    }
    const created: AccountDeletion = {
      userId: input.targetId,
      requestedBy: input.requestedBy,
      reason: input.reason,
      status: 'pending',
      stepsDone: [],
      stepsFailed: {},
      requestedAt: input.now,
      completedAt: null,
    };
    this.sagas.set(input.targetId, created);
    this.events.push(input.targetId);
    return ok(created);
  }

  async find(userId: string): Promise<Result<AccountDeletion | null, AppError>> {
    return ok(this.sagas.get(userId) ?? null);
  }

  async recordStep(
    userId: string,
    step: DeletionStep,
    outcome: 'done' | 'failed',
    reason: string | null,
  ): Promise<Result<AccountDeletion | null, AppError>> {
    if (this.failWith !== undefined) return err(this.failWith);
    const current = this.sagas.get(userId);
    if (current === undefined) return ok(null);
    const next = applyStepReport(current, step, outcome, reason);
    this.sagas.set(userId, next);
    return ok(next);
  }

  async complete(userId: string, now: Date): Promise<Result<AccountDeletion | null, AppError>> {
    const current = this.sagas.get(userId);
    if (current === undefined) return ok(null);
    if (current.status !== 'completed') this.signInsRemoved.push(userId);
    const done: AccountDeletion = { ...current, status: 'completed', completedAt: now };
    this.sagas.set(userId, done);
    return ok(done);
  }
}
