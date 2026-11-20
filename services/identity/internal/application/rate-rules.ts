import { ok, type AppError, type RateLimiter, type RateRules, type Result } from '@ott/kernel';

/**
 * identity's per-user rate rules (E06, FR-11.1, D-148). Same shape and same
 * contract as chat's `rate-rules.ts`: the names are what a use case asks for,
 * the numbers are defaults for `make dev` and tests, and a deployed function
 * takes its numbers from `RATE_LIMITS` (Terraform, `terraform/config/limits`).
 *
 * A friend request is the one action here that reaches another person's
 * inbox, so it is the tightest; search is a read, limited only against scraping
 * the directory.
 */
export const IdentityRate = {
  friendRequest: 'identity.friendRequest',
  search: 'identity.search',
  /** D-160 — "people you may know": a read that joins friend-of-friend rows, so it is metered. */
  suggestions: 'identity.suggestions',
  /** D-154 — an admin granting or revoking admin access. */
  adminChange: 'identity.adminChange',
  /** D-167 — a presigned upload for a profile cover: it mints an S3 write grant, so it is metered per user. */
  coverUpload: 'identity.coverUpload',
  /** D-175 — regenerating my friend QR. A person does it rarely; a script rotating in a loop is what this stops. */
  qrRotate: 'identity.qrRotate',
  /** D-175 — resolving a scanned token to a profile. Counts every attempt, hit or miss: it is the brake on guessing. */
  qrResolve: 'identity.qrResolve',
} as const;

export type IdentityRateRule = (typeof IdentityRate)[keyof typeof IdentityRate];

export const IDENTITY_RATE_DEFAULTS: RateRules = {
  [IdentityRate.friendRequest]: { limit: 60, windowSec: 3600 },
  [IdentityRate.search]: { limit: 120, windowSec: 60 },
  [IdentityRate.suggestions]: { limit: 30, windowSec: 60 },
  [IdentityRate.adminChange]: { limit: 30, windowSec: 3600 },
  [IdentityRate.coverUpload]: { limit: 20, windowSec: 3600 },
  [IdentityRate.qrRotate]: { limit: 10, windowSec: 3600 },
  [IdentityRate.qrResolve]: { limit: 60, windowSec: 60 },
};

/** An absent limiter means "no limit"; one that cannot count fails open (`createRateLimiter`). */
export const takeRate = (
  limiter: RateLimiter | undefined,
  rule: IdentityRateRule,
  userId: string,
): Promise<Result<void, AppError>> =>
  limiter === undefined ? Promise.resolve(ok(undefined)) : limiter.take(rule, userId);
