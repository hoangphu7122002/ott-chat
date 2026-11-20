import { LambdaClient } from '@aws-sdk/client-lambda';
import { systemClock } from '@ott/kernel';
import { verifyAccessToken, withWarmup } from '@ott/platform';
import { createPostgresRateLimiter, db } from '@ott/platform/postgres';
import { IDENTITY_RATE_DEFAULTS } from '@identity/application/rate-rules.js';
import { createAdminDirectory } from '@identity/adapters/outbound/store/admin-directory.js';
import { createAdminAccountRepository } from '@identity/adapters/outbound/store/admin-account-repository.js';
import { createAccountDeletionRepository } from '@identity/adapters/outbound/store/account-deletion-repository.js';
import { createBlockRepository } from '@identity/adapters/outbound/store/block-repository.js';
import { createFriendQrRepository } from '@identity/adapters/outbound/store/friend-qr-repository.js';
import { createFriendRequestRepository } from '@identity/adapters/outbound/store/friend-request-repository.js';
import { createPublicObjectStoreFromConfig } from '@ott/platform/storage';
import { createOutboxRelayTrigger } from '@identity/adapters/outbound/outbox/relay-trigger.js';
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

/**
 * E06, FR-11.1, D-148 — the per-user limiter, counting in `identity.rate_counters`.
 * Rules are the defaults overridden by `RATE_LIMITS` (Terraform, `config/limits`).
 * Fails open if the table is unreachable.
 */
const limiter = createPostgresRateLimiter({ db, schema: 'identity', defaults: IDENTITY_RATE_DEFAULTS });

/**
 * D-165: after a request that may have written, wake identity's outbox relay
 * instead of leaving the event to its one-minute schedule (D-145 did this for
 * chat). `OUTBOX_RELAY_FUNCTION_NAME` is set by Terraform (`outbox.tf`) and
 * names the relay's `live` alias; unset, nothing is woken.
 */
const outboxRelayFunction = process.env['OUTBOX_RELAY_FUNCTION_NAME'];
const outboxRelay =
  outboxRelayFunction === undefined || outboxRelayFunction.length === 0
    ? {}
    : { outboxRelay: createOutboxRelayTrigger(new LambdaClient({}), outboxRelayFunction) };

export const handler = withWarmup(
  createHandler({
    ...outboxRelay,
    limiter,
    profiles: createProfileRepository(db),
    requests: createFriendRequestRepository(db),
    blocks: createBlockRepository(db),
    qr: createFriendQrRepository(db),
    admins: createAdminDirectory(db),
    adminAccounts: createAdminAccountRepository(db),
    deletions: createAccountDeletionRepository(db),
    clock: systemClock,
    verifyAccessToken,
    ...avatars,
  }),
);
