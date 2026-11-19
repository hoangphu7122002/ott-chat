import { systemClock } from '@ott/kernel';
import { verifyAccessToken } from '@ott/platform';
import { createPostgresRateLimiter, type Database } from '@ott/platform/postgres';
import { IDENTITY_RATE_DEFAULTS } from '@identity/application/rate-rules.js';
import { createAdminDirectory } from '@identity/adapters/outbound/store/admin-directory.js';
import { createAdminAccountRepository } from '@identity/adapters/outbound/store/admin-account-repository.js';
import { createAccountDeletionRepository } from '@identity/adapters/outbound/store/account-deletion-repository.js';
import { createBlockRepository } from '@identity/adapters/outbound/store/block-repository.js';
import { createFriendRequestRepository } from '@identity/adapters/outbound/store/friend-request-repository.js';
import { createPublicObjectStoreFromConfig } from '@ott/platform/storage';
import { createProfileRepository } from '@identity/adapters/outbound/store/profile-repository.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';

/**
 * Everything identity's HTTP entrypoint needs, built from a database and an
 * environment. Shared by `lambda.ts` and the container (`tools/api-server`, D-164),
 * so a repository added here reaches both. Runs once per process (AGENTS rule 8).
 */
export function createIdentityDeps(
  db: Database,
  env: Readonly<Record<string, string | undefined>>,
): IdentityDeps {
  /**
   * D-122 — profile avatars. Both variables are set by Terraform (`media.tf`,
   * `avatar_lambda_environment`) only where the `/avatars/*` behaviour exists;
   * absent, `avatars` is not on the deps and the avatar routes answer 404, the
   * same gate chat's release-#6 media uses.
   */
  const avatarBucket = env['MEDIA_BUCKET'];
  const avatarPublicBaseUrl = env['AVATAR_PUBLIC_BASE_URL'];
  const avatars =
    avatarBucket === undefined || avatarPublicBaseUrl === undefined
      ? {}
      : {
          avatars: createPublicObjectStoreFromConfig({
            bucket: avatarBucket,
            publicBaseUrl: avatarPublicBaseUrl,
          }),
        };

  /**
   * E06, FR-11.1, D-148 — the per-user limiter, counting in `identity.rate_counters`.
   * Rules are the defaults overridden by `RATE_LIMITS` (Terraform, `config/limits`).
   * Fails open if the table is unreachable.
   */
  const limiter = createPostgresRateLimiter({ db, schema: 'identity', defaults: IDENTITY_RATE_DEFAULTS });

  return {
    limiter,
    profiles: createProfileRepository(db),
    requests: createFriendRequestRepository(db),
    blocks: createBlockRepository(db),
    admins: createAdminDirectory(db),
    adminAccounts: createAdminAccountRepository(db),
    deletions: createAccountDeletionRepository(db),
    clock: systemClock,
    verifyAccessToken,
    ...avatars,
  };
}
