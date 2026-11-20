import type { AppError, Clock, Result } from '@ott/kernel';
import type { AccountDeletion, DeletionStep } from '@identity/domain/account-deletion.js';
import type { AdminAccount, AdminAccountPage } from '@identity/domain/admin-account.js';
import type { RoleAuditPage } from '@identity/domain/admin-audit.js';
import type { AdminEntry, AdminGrant } from '@identity/domain/admin-roster.js';
import type { AvatarUrl } from '@identity/domain/avatar-url.js';
import type { CoverUrl } from '@identity/domain/cover-url.js';
import type { Block } from '@identity/domain/block.js';
import type { DisplayName } from '@identity/domain/display-name.js';
import type { FriendRequest } from '@identity/domain/friend-request.js';
import type { Profile } from '@identity/domain/profile.js';
import type { RoleName } from '@identity/domain/role.js';

export type { Clock };

/** What a use case needs from wherever profiles are stored. */
export interface ProfileRepository {
  findById(id: string): Promise<Result<Profile, AppError>>;
  findByEmailOrName(query: string, limit: number): Promise<Result<Profile[], AppError>>;
  /** Every active profile among `ids`, in no particular order; an id with none is simply absent. */
  findByIds(ids: readonly string[]): Promise<Result<Profile[], AppError>>;
  updateDisplayName(id: string, name: DisplayName): Promise<Result<void, AppError>>;
  updateAvatar(id: string, avatar: AvatarUrl): Promise<Result<void, AppError>>;
  /** D-167. Sets or (with `url: null`) clears the profile cover. */
  updateCover(id: string, cover: CoverUrl): Promise<Result<void, AppError>>;
  /** D-173. Sets whichever of the two privacy toggles is present; the other is left alone. */
  updatePrivacy(
    id: string,
    privacy: { readonly showReadReceipts?: boolean; readonly showLastSeen?: boolean },
  ): Promise<Result<void, AppError>>;
}

/**
 * D-175 (FR-1.17) — the personal friend-QR token. One current token per user;
 * issuing a new one kills the old at once.
 */
export interface FriendQrRepository {
  /**
   * The user's current token, creating one from `candidate` when they have none.
   * Idempotent and safe under a race: two first calls both return the **same** token.
   */
  getOrCreate(userId: string, candidate: string, now: Date): Promise<Result<string, AppError>>;
  /** Replaces the user's token with `token`; the previous one resolves to nobody from this moment. */
  rotate(userId: string, token: string, now: Date): Promise<Result<void, AppError>>;
  /** Whose token this is; `null` when it is unknown, rotated away or its owner's row is deleted. */
  findUserId(token: string): Promise<Result<string | null, AppError>>;
}

/** How a request's recipient answers it, or its sender takes it back. */
export type FriendRequestResponse = 'accepted' | 'declined' | 'cancelled';

/**
 * Friend requests and the friendships they become (D-120, FR-1.6).
 *
 * The invariant every method leans on: **at most one live row per unordered
 * pair** — a pending request or an accepted one, not soft-deleted. Every read
 * here ignores soft-deleted rows (NFR-10).
 */
export interface FriendRequestRepository {
  findById(id: string): Promise<Result<FriendRequest | null, AppError>>;
  /** The live row between `a` and `b`, in either direction; `null` when there is none. */
  findLiveBetween(a: string, b: string): Promise<Result<FriendRequest | null, AppError>>;
  /**
   * Inserts a pending request. CONFLICT when the pair already has a live row —
   * which is how two people asking each other at the same instant is caught.
   */
  create(
    id: string,
    fromUserId: string,
    toUserId: string,
    now: Date,
  ): Promise<Result<FriendRequest, AppError>>;
  /**
   * Moves a **pending** request to `status`. Returns the updated row, or `null`
   * when it was no longer pending (answered, withdrawn or ended meanwhile) —
   * never a second transition.
   */
  respond(
    id: string,
    status: FriendRequestResponse,
    now: Date,
  ): Promise<Result<FriendRequest | null, AppError>>;
  /** Soft-deletes the live row between `a` and `b`, if any. Idempotent. */
  endBetween(a: string, b: string, now: Date): Promise<Result<void, AppError>>;
  /** Pending requests to (`incoming`) or from (`outgoing`) `userId`, newest first. */
  listPending(userId: string, direction: 'incoming' | 'outgoing'): Promise<Result<FriendRequest[], AppError>>;
  /** `userId`'s live accepted requests, either direction: their friends. */
  listFriends(userId: string): Promise<Result<FriendRequest[], AppError>>;
  /**
   * D-160, FR-1.15 — "people you may know": friends of `userId`'s friends, most
   * mutual friends first (ties by id), at most `limit`. Excludes `userId`, their
   * friends, anyone with a pending request either way, anyone blocked either way
   * and soft-deleted profiles. Bounded: it reads at most `MAX_FRIENDS_SCANNED`
   * of the caller's friends, through the `from`/`to` indexes, never a table scan.
   */
  suggestByMutualFriends(userId: string, limit: number): Promise<Result<PersonSuggestion[], AppError>>;
}

/** One candidate from `suggestByMutualFriends`: who, and how many friends they share with the asker. */
export interface PersonSuggestion {
  readonly userId: string;
  readonly mutualCount: number;
}
/** Blocks (D-120). Every read ignores unblocked (soft-deleted) rows. */
export interface BlockRepository {
  /** Idempotent: blocking twice keeps one row; blocking again after an unblock revives it. */
  block(blockerId: string, blockedId: string, now: Date): Promise<Result<void, AppError>>;
  /** Idempotent: unblocking someone never blocked succeeds. */
  unblock(blockerId: string, blockedId: string, now: Date): Promise<Result<void, AppError>>;
  /** Whether `blockerId` currently blocks `blockedId` — one direction. */
  has(blockerId: string, blockedId: string): Promise<Result<boolean, AppError>>;
  /** Whether either of the two currently blocks the other. */
  existsBetween(a: string, b: string): Promise<Result<boolean, AppError>>;
  /** Who `blockerId` blocks, newest first. */
  list(blockerId: string): Promise<Result<Block[], AppError>>;
}

/**
 * Who holds which management role (D-125, D-154, D-161): `identity.account_roles`.
 * A revoked (or soft-deleted) grant is no role. `grant` and `revoke` write
 * `identity.admin_audit` in the same transaction as the change: both happen or
 * neither. Both lock the target's live grants and apply `checkRoleChange` to
 * them inside that transaction, and both audit a refusal on a superadmin
 * (`refused`) in it.
 */
export interface AdminDirectory {
  /** The live roles of `userId` that this build knows; `[]` for a plain user. Read on every admin request. */
  rolesOf(userId: string): Promise<Result<RoleName[], AppError>>;
  /** Everyone holding at least one live role, earliest grant first. */
  list(): Promise<Result<AdminEntry[], AppError>>;
  /**
   * Grants `role` to the **existing, live account** whose email is `email`
   * (already lower case; matched case-insensitively). Never creates an account:
   * NOT_FOUND when no live account has that email. Idempotent: a role already
   * held answers `alreadyAdmin: true` and writes nothing.
   */
  grant(input: RoleChange & { readonly email: string }): Promise<Result<AdminGrant, AppError>>;
  /** Revokes `role` from `targetId` (sets `revoked_at`) and audits it. NOT_FOUND when they do not hold it. */
  revoke(input: RoleChange & { readonly targetId: string }): Promise<Result<void, AppError>>;
  /**
   * Sets exactly which of the roles the actor may manage `targetId` holds
   * (D-161): grants the missing, revokes the extra, each checked with
   * `checkRoleChange` and audited, all in one transaction. A role the actor may
   * not manage is never touched. NOT_FOUND when `targetId` is no live account.
   * Returns the entry afterwards, `null` when no role is left.
   */
  setRoles(input: {
    readonly actorId: string;
    readonly actorRoles: readonly RoleName[];
    readonly targetId: string;
    readonly roles: readonly RoleName[];
  }): Promise<Result<AdminEntry | null, AppError>>;
  /** Audits a refused attempt on a superadmin (`refused`, `reason` = what was attempted). */
  auditRefusal(actorId: string, targetId: string, attempted: string): Promise<Result<void, AppError>>;
  /** `ROLE_AUDIT_ACTIONS` rows of `identity.admin_audit`, newest first, keyset-paged. */
  roleAudit(limit: number, cursor: string | null): Promise<Result<RoleAuditPage, AppError>>;
}

/** Who changes which role. `actorRoles` were read live for this request (D-161). */
export interface RoleChange {
  readonly actorId: string;
  readonly actorRoles: readonly RoleName[];
  readonly role: RoleName;
}

/**
 * The admin app's view of accounts, and the two actions on them (D-126).
 * `lock` and `unlock` write `identity.admin_audit` in the same transaction as
 * the change to `auth.users.banned_until`: both happen or neither.
 */
export interface AdminAccountRepository {
  /** Newest first, keyset-paged. `q` matches email or display name, accent-insensitive; `null` is no filter. */
  list(q: string | null, limit: number, cursor: string | null): Promise<Result<AdminAccountPage, AppError>>;
  /** The account, or `null` when `userId` names no account. */
  find(userId: string): Promise<Result<AdminAccount | null, AppError>>;
  /** Bans `targetId` for a very long time and audits it. NOT_FOUND when there is no such user. */
  lock(actorId: string, targetId: string, reason: string | null): Promise<Result<void, AppError>>;
  /** Clears the ban and audits it. NOT_FOUND when there is no such user. */
  unlock(actorId: string, targetId: string): Promise<Result<void, AppError>>;
}

/** What `AccountDeletionRepository.request` needs (FR-1.10, FR-1.11). */
export interface DeletionRequest {
  readonly targetId: string;
  /** The user themself, or the admin. */
  readonly requestedBy: string;
  readonly reason: string | null;
  /** The admin to audit in `identity.admin_audit`; `null` when the user asked (their own row is the record). */
  readonly auditedActorId: string | null;
  /** Admin only: an existing, unfinished saga is re-driven (failures forgotten, `AccountDeleted` sent again). */
  readonly redrive: boolean;
  readonly now: Date;
}

/**
 * The deletion saga's store (D-147). Every method is one transaction and is
 * idempotent; `identity.account_deletions` is the state, `identity.outbox` the
 * way the other services hear of it.
 */
export interface AccountDeletionRepository {
  /**
   * Starts the saga for `targetId` **in one transaction**: soft-deletes the
   * profile (name and email anonymised, avatar cleared), their contacts, friend
   * requests and blocks in both directions, bans the sign-in so it stops
   * working, inserts the saga row, writes `AccountDeleted` to the outbox, and —
   * when `auditedActorId` is set — the audit row. All of it or none.
   *
   * Idempotent: when a saga row already exists it is returned unchanged and
   * nothing is written, except that `redrive` on an unfinished one clears its
   * failures and writes `AccountDeleted` again. NOT_FOUND when `targetId`
   * names no account.
   */
  request(input: DeletionRequest): Promise<Result<AccountDeletion, AppError>>;
  /** The saga for `userId`, or `null` when none was requested. */
  find(userId: string): Promise<Result<AccountDeletion | null, AppError>>;
  /**
   * Records one service's report under a row lock and returns the saga as it
   * now stands; `null` when `userId` has no saga (a stray event: acknowledge it).
   * Rules: `applyStepReport` in the domain.
   */
  recordStep(
    userId: string,
    step: DeletionStep,
    outcome: 'done' | 'failed',
    reason: string | null,
  ): Promise<Result<AccountDeletion | null, AppError>>;
  /**
   * The last step: removes the sign-in (`auth.users`) and marks the saga
   * `completed`. Callers check every step is done first. Idempotent; `null`
   * when there is no saga.
   */
  complete(userId: string, now: Date): Promise<Result<AccountDeletion | null, AppError>>;
}

/**
 * Where profile pictures, and the profile cover (D-167), are stored (D-122). The bytes never pass through this
 * service (AGENTS rule 10): it presigns an upload the browser sends straight
 * to storage, and later looks the object up before trusting its key (D-53).
 *
 * - `presignUpload` pins `contentType` and caps the size at `maxBytes`.
 * - `head` answers `null` when no object exists under `key`, never an error.
 * - `publicUrl` is pure: the URL anyone may load `key` from.
 */
export interface AvatarStorage {
  presignUpload(
    key: string,
    contentType: string,
    maxBytes: number,
    expiresSeconds: number,
  ): Promise<Result<{ url: string; fields: Record<string, string> }, AppError>>;
  head(key: string): Promise<Result<{ contentType: string; sizeBytes: number } | null, AppError>>;
  publicUrl(key: string): string;
}

/**
 * D-145, D-165: asks identity's outbox relay to run now. Every change identity
 * publishes (a block, a friend request, a role, a profile, a deletion) is
 * written to `identity.outbox` by a trigger, in the same transaction as the
 * change (D-130); the relay publishes it, and until it runs another service's
 * copy is stale: a blocked person can still message the blocker. The relay's
 * schedule is one minute at best, so the HTTP entrypoint wakes it after a
 * request that may have written.
 *
 * **Best-effort, and never throws.** Call it only after the change has
 * committed: the relay reads what is committed. A wake that fails or is
 * skipped costs lateness, not loss: the row is still in the outbox and the
 * schedule publishes it. Implementations must therefore swallow their own
 * failures, and a caller must never let a wake reach its own response. Waking
 * twice is harmless: the relay is idempotent (`event_id`) and its runs split
 * the backlog (`for update skip locked`).
 */
export interface OutboxRelayTrigger {
  wake(): Promise<void>;
}
