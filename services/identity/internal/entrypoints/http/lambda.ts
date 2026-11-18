import { systemClock } from '@ott/kernel';
import { verifyAccessToken } from '@ott/platform';
import { db } from '@ott/platform/postgres';
import { createAdminDirectory } from '@identity/adapters/outbound/store/admin-directory.js';
import { createAdminAccountRepository } from '@identity/adapters/outbound/store/admin-account-repository.js';
import { createAccountDeletionRepository } from '@identity/adapters/outbound/store/account-deletion-repository.js';
import { createBlockRepository } from '@identity/adapters/outbound/store/block-repository.js';
import { createFriendRequestRepository } from '@identity/adapters/outbound/store/friend-request-repository.js';
import { createPublicObjectStoreFromConfig } from '@ott/platform/storage';
import { createProfileRepository } from '@identity/adapters/outbound/store/profile-repository.js';
import { createHandler } from './main.js';

/**
 * What AWS actually invokes. Separate from `main.ts` so the handler factory
 * stays unit-testable with fakes: importing this module opens a database
 * connection and validates the environment, and a test should have to do
 * neither.
 *
 * Everything below runs **once per container, at module load** — not per
 * invocation (AGENTS rule 8). A pool created inside the handler would open a
 * new one on every request and exhaust the database under exactly the load
 * this system is built for.
 */
/**
 * D-122 — profile avatars. Both variables are set by Terraform (`media.tf`,
 * `avatar_lambda_environment`) only where the `/avatars/*` behaviour exists;
 * absent, `avatars` is not on the deps and the avatar routes answer 404, the
 * same gate chat's release-#6 media uses.
 */
const avatarBucket = process.env['MEDIA_BUCKET'];
const avatarPublicBaseUrl = process.env['AVATAR_PUBLIC_BASE_URL'];
const avatars =
  avatarBucket === undefined || avatarPublicBaseUrl === undefined
    ? {}
    : {
        avatars: createPublicObjectStoreFromConfig({
          bucket: avatarBucket,
          publicBaseUrl: avatarPublicBaseUrl,
        }),
      };

export const handler = createHandler({
  profiles: createProfileRepository(db),
  requests: createFriendRequestRepository(db),
  blocks: createBlockRepository(db),
  admins: createAdminDirectory(db),
  adminAccounts: createAdminAccountRepository(db),
  deletions: createAccountDeletionRepository(db),
  clock: systemClock,
  verifyAccessToken,
  ...avatars,
});
