import type { Clock, RateLimiter } from '@ott/kernel';
import type { HttpHandler, VerifyAccessToken } from '@ott/platform/http';
import type {
  AccountDeletionRepository,
  AdminAccountRepository,
  AdminDirectory,
  AvatarStorage,
  BlockRepository,
  FriendQrRepository,
  FriendRequestRepository,
  OutboxRelayTrigger,
  ProfileRepository,
} from '@identity/application/ports.js';

/**
 * What every identity handler needs. This is the only part of this service's HTTP
 * layer that is its own — the request and response shapes, the caller, the
 * responder and the router all live in `@ott/platform/http`, identical in every
 * service.
 */
export interface IdentityDeps {
  readonly profiles: ProfileRepository;
  /** D-120: friend requests and the friendships they become. */
  readonly requests: FriendRequestRepository;
  readonly blocks: BlockRepository;
  /**
   * D-175, the personal friend QR. Optional like `avatars`: absent answers 404 on
   * those routes only, so an environment not yet given it keeps working.
   */
  readonly qr?: FriendQrRepository;
  /** D-125: who may use the admin app. */
  readonly admins: AdminDirectory;
  /** D-126: the accounts list, lock and unlock. */
  readonly adminAccounts: AdminAccountRepository;
  /** D-147: the account-deletion saga (FR-1.10, FR-1.11). */
  readonly deletions: AccountDeletionRepository;
  /**
   * D-122, profile avatars. Absent where no bucket is configured (`make dev`
   * without LocalStack, an environment before release #11's Terraform): the
   * avatar routes answer 404 and everything else works as before.
   */
  readonly avatars?: AvatarStorage;
  /**
   * E06, FR-11.1, D-148 — per-user limiter behind friend requests and user
   * search. Optional like `avatars`: absent means unlimited.
   */
  readonly limiter?: RateLimiter;
  /**
   * D-165: wakes the outbox relay after a request that may have written.
   * Optional: `OUTBOX_RELAY_FUNCTION_NAME` unset (`make dev`, tests) means no
   * wake, and the relay's own schedule (or the dev server's loop) publishes.
   */
  readonly outboxRelay?: OutboxRelayTrigger;
  readonly clock: Clock;
  readonly verifyAccessToken: VerifyAccessToken;
}

export type IdentityHandler = HttpHandler<IdentityDeps>;
