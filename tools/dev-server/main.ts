import { randomUUID } from 'node:crypto';
import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import { appError, err, ErrorCode, ok, systemClock } from '@ott/kernel';
import { verifyAccessToken } from '@ott/platform';
import {
  handleRequest,
  matchRoute,
  readServiceTokenConfig,
  SERVICE_TOKEN_HEADER,
  stripBasePath,
  type HttpApp,
  type HttpMethod,
  type HttpResponse,
  type RawRequest,
  type ServiceTokenConfig,
} from '@ott/platform/http';
import { identityApp } from '@identity/adapters/inbound/http/routes.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';
import { chatApp } from '@chat/adapters/inbound/http/routes.js';
import { analyticsApp } from '@analytics/adapters/inbound/http/routes.js';
import { aiApp } from '@ai/adapters/inbound/http/routes.js';
import { notificationApp } from '@notification/adapters/inbound/http/routes.js';
import type { NotificationHttpDeps } from '@notification/adapters/inbound/http/types.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import { parseCallsEnabled } from '@chat/domain/call.js';
import type { AnalyticsDeps } from '@analytics/adapters/inbound/http/types.js';
import type { AiDeps } from '@ai/adapters/inbound/http/types.js';
import type { Database, Sql } from '@ott/platform/postgres';

/**
 * The whole system on the host, no AWS (ADR-004): every service's `HttpApp` is
 * served by one Express app, and each handler is called directly — no emulated
 * Lambda runtime (D-86).
 *
 * Express does no routing here beyond "give me every request": the match is
 * `handleRequest`, the same code path the deployed Lambda entrypoint takes. A
 * route that resolves in dev therefore resolves the same way in production,
 * which was not true while each transport carried its own router.
 */
// Env-overridable so a second checkout can run its own API alongside the usual
// one — the same reason `clients/web/vite.config.ts` takes its proxy target and
// port from the environment.
const PORT = Number(process.env['PORT'] ?? 3000);

/**
 * A service mounted on the dev server. `Deps` is closed over by `serve` rather
 * than carried as a type parameter, so mounts of different services live in one
 * list without a cast — the compiler still checks each `serviceMount` call.
 *
 * `owns` decides dispatch, not `basePath` alone: AGENTS rule 13 puts every
 * service on the same `/v1/` (here `/api/v1`), so two mounts can share a
 * `basePath` and differ only in their own route tables — API Gateway tells them
 * apart in production because each route is its own Lambda; this process has to
 * ask each app whether the path is actually one of its routes.
 */
interface ServiceMount {
  readonly owns: (method: HttpMethod, path: string) => boolean;
  readonly serve: (raw: RawRequest) => Promise<HttpResponse>;
}

function serviceMount<Deps>(app: HttpApp<Deps>, deps: Deps): ServiceMount {
  return {
    owns: (method, path) => {
      const stripped = stripBasePath(app, path);
      return stripped !== undefined && matchRoute(app.routes, method, stripped) !== undefined;
    },
    serve: (raw) =>
      handleRequest(app, deps, raw, (cause) => console.error('[dev-server] unhandled error', cause)),
  };
}

/** A repeated header/query value collapses to its first entry; anything else is absent. */
function collapseToString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

function normalize(source: Record<string, unknown>): Record<string, string | undefined> {
  const result: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(source)) result[key] = collapseToString(value);
  return result;
}

function sendResponse(res: Response, response: HttpResponse): void {
  if (response.headers !== undefined) {
    for (const [k, v] of Object.entries(response.headers)) {
      res.setHeader(k, v);
    }
  }
  if (response.body === undefined) {
    res.status(response.status).end();
    return;
  }
  res.status(response.status).json(response.body);
}

function mount(app: Express, mounts: readonly ServiceMount[]): void {
  app.use((req: Request, res: Response, next: NextFunction) => {
    const path = req.path;
    const method = req.method.toLowerCase() as HttpMethod;
    const owner = mounts.find((m) => m.owns(method, path));
    if (owner === undefined) {
      next();
      return;
    }

    owner
      .serve({
        method: req.method,
        path,
        headers: normalize(req.headers),
        query: normalize(req.query as Record<string, unknown>),
        body: req.body as unknown,
      })
      .then((response) => sendResponse(res, response), next);
  });
}

/**
 * The identity repositories, wired to the pool they are built to receive.
 *
 * This was written while ticket #5 was still in flight, so the shape of its
 * exports had to be guessed — and the guess was a no-argument constructor. The
 * repositories actually take the database by constructor injection, which is the
 * correct design; what hid the mismatch was an `as { … }` cast, which told
 * TypeScript to stop checking. Every test on both sides passed and the seam
 * between them was broken. The cast is gone, so the compiler checks the wiring.
 */
async function loadIdentityDeps(localBucket: boolean): Promise<IdentityDeps | undefined> {
  try {
    const [
      { createProfileRepository },
      { createFriendRequestRepository },
      { createFriendQrRepository },
      { createBlockRepository },
      { createAdminDirectory },
      { createAdminAccountRepository },
      { createAccountDeletionRepository },
      { db, createPostgresRateLimiter },
      { IDENTITY_RATE_DEFAULTS },
      avatars,
    ] = await Promise.all([
      import('@identity/adapters/outbound/store/profile-repository.js'),
      import('@identity/adapters/outbound/store/friend-request-repository.js'),
      import('@identity/adapters/outbound/store/friend-qr-repository.js'),
      import('@identity/adapters/outbound/store/block-repository.js'),
      import('@identity/adapters/outbound/store/admin-directory.js'),
      import('@identity/adapters/outbound/store/admin-account-repository.js'),
      import('@identity/adapters/outbound/store/account-deletion-repository.js'),
      import('@ott/platform/postgres'),
      import('@identity/application/rate-rules.js'),
      loadAvatarDeps(localBucket),
    ]);
    return {
      // E06 — the same per-user limiter the deployed function has, on identity.rate_counters.
      limiter: createPostgresRateLimiter({ db, schema: 'identity', defaults: IDENTITY_RATE_DEFAULTS }),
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
    };
  } catch (cause) {
    console.warn('[dev-server] could not load identity repositories — its routes are not mounted.', cause);
    return undefined;
  }
}

/** LocalStack, as `make dev-up` starts it and `scripts/localstack-init` provisions it. */
const LOCALSTACK_ENDPOINT = process.env['LOCALSTACK_ENDPOINT'] ?? 'http://127.0.0.1:4566';
/** `scripts/localstack-init/01-resources.sh` creates exactly this bucket. */
const LOCALSTACK_MEDIA_BUCKET = process.env['MEDIA_BUCKET'] ?? 'ott-media';

/**
 * Is LocalStack actually listening? Any HTTP answer at all means yes — an
 * unsigned request is expected to be refused, and a refusal is still a reply.
 * Only a connection error means no.
 *
 * Worth the probe: without it, a laptop with no `make dev-up` gets media deps
 * that presign happily (presigning is pure crypto and never calls AWS) and
 * then fail at `verify`'s HeadObject with a 500 carrying `ECONNREFUSED`. With
 * it, that laptop gets the same 404 `media is not available in this
 * environment` a deployment mid-rollout gets, which is the documented answer.
 */
async function localStackIsUp(): Promise<boolean> {
  try {
    await fetch(`${LOCALSTACK_ENDPOINT}/${LOCALSTACK_MEDIA_BUCKET}?max-keys=0`, {
      method: 'HEAD',
      signal: AbortSignal.timeout(1500),
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Release #6 — media. Deployed, this is gated on the same four variables
 * `entrypoints/http/lambda.ts` reads, and that entrypoint is unchanged: absent
 * there still means `media` is simply not on `ChatDeps`, and both media routes
 * still answer 404 in an environment where T4's Terraform has not applied.
 *
 * Here they fall back to LocalStack instead, because a laptop has no Terraform
 * and a 404 on `…/media/view-url` means no image, video or document can render
 * at all — the three attachment renderers could only ever be tested by feeding
 * a component bytes by hand.
 *
 * Building the S3 client *inside* `createMediaSignerFromEnv` (rather than
 * importing `@aws-sdk/client-s3` here and passing one in) is deliberate: this
 * file is part of the workspace root package, which resolves that dependency
 * on its own — root is on 3.1136.0 where `@ott/chat` is on 3.1141.0 — and two
 * structurally different `S3Client` types crossing a function boundary do not
 * typecheck under `exactOptionalPropertyTypes`. See the comment on
 * `createMediaSignerFromEnv` itself. The root's own `S3Client` below never
 * crosses into `@ott/chat`; it is only ever handed to the root's own
 * `@aws-sdk/s3-request-presigner`, which is pinned to the same 3.1136.0.
 */
async function loadMediaDeps() {
  const bucket = process.env['MEDIA_BUCKET'];
  const cdnDomain = process.env['MEDIA_CDN_DOMAIN'];
  const keyPairId = process.env['MEDIA_CF_KEY_PAIR_ID'];
  const privateKeyB64 = process.env['MEDIA_CF_PRIVATE_KEY_B64'];

  const { createMediaSignerFromEnv } = await import('@chat/adapters/outbound/media/media-signer.js');

  if (
    bucket !== undefined &&
    cdnDomain !== undefined &&
    keyPairId !== undefined &&
    privateKeyB64 !== undefined
  ) {
    return {
      media: createMediaSignerFromEnv(
        {
          bucket,
          cdnDomain,
          keyPairId,
          privateKey: Buffer.from(privateKeyB64, 'base64').toString('utf8'),
        },
        { endpoint: LOCALSTACK_ENDPOINT },
      ),
    };
  }

  if (!(await localStackIsUp())) {
    console.warn(
      `[dev-server] no MEDIA_* variables and nothing answering at ${LOCALSTACK_ENDPOINT} — media routes answer 404. Run 'make dev-up'.`,
    );
    return {};
  }

  const { MEDIA_URL_TTL_SECONDS } = await import('@chat/contract/api/media.js');
  const [{ GetObjectCommand, S3Client }, { getSignedUrl }] = await Promise.all([
    import('@aws-sdk/client-s3'),
    import('@aws-sdk/s3-request-presigner'),
  ]);

  const s3 = new S3Client({
    endpoint: LOCALSTACK_ENDPOINT,
    region: 'ap-southeast-1',
    forcePathStyle: true,
    // LocalStack checks neither, but the SDK refuses to sign with no
    // credentials configured at all — same pair every integration test here
    // hands it.
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
  });

  /**
   * `uploadUrl` and `verify` are taken as they are: both already work against
   * LocalStack unchanged, and the presigned POST carries the same conditions
   * production's does — `content-length-range`, a pinned `Content-Type` field,
   * and a key under `uploads/<callerId>/`. Reusing them is the point; a second
   * implementation here would be a second thing to keep true.
   *
   * `viewUrl` is the one method that cannot work locally, and this is the one
   * place where local and deployed behaviour genuinely differ.
   *
   * Deployed, `viewUrl` signs a CloudFront URL. LocalStack's community edition
   * has no CloudFront. Signing one anyway would *succeed* — it is pure local
   * crypto and never calls AWS — and hand the browser a signed URL for a
   * domain that does not resolve. So this replaces it with an S3 presigned GET
   * against LocalStack, and that is a real difference, not an emulation:
   *
   *   · the CloudFront signature itself is never exercised here, and neither
   *     is the key pair or the distribution's behaviour in front of the bucket;
   *   · D-50 chose CloudFront signing over an S3 presign for a reason this
   *     substitute cannot reproduce. A browser plays video with range requests
   *     spread over the whole viewing session, each carrying the signature it
   *     was handed at the start; an S3 presign that outlives only the first
   *     request 403s mid-playback with nothing in any log that looks like an
   *     error. With a 2-hour TTL and a 6-second local clip that never bites.
   *     It would in production. Nothing local can catch it.
   *   · CloudFront is same-origin with the app in a deployed environment;
   *     `127.0.0.1:4566` is not same-origin with `localhost:5174`, so the
   *     browser ignores `MessageAttachment`'s `download` attribute and
   *     navigates instead. The attribute is correct and must stay — it simply
   *     is not exercised on a laptop.
   */
  const signer = createMediaSignerFromEnv(
    {
      bucket: LOCALSTACK_MEDIA_BUCKET,
      // Read by `viewUrl` alone, and `viewUrl` is replaced below, so these
      // three are unreachable. They are not a CloudFront distribution waiting
      // to be filled in: there is none to point at. Do not try to make them
      // real.
      cdnDomain: 'cloudfront.invalid.localstack-has-no-cloudfront',
      keyPairId: 'unused-locally',
      privateKey: 'unused-locally',
    },
    { endpoint: LOCALSTACK_ENDPOINT },
  );

  // `warn`, not `info`: this is the one place the dev server knowingly behaves
  // unlike a deployment, and a line nobody sees is how that stops being known.
  console.warn(
    `[dev-server] media: LocalStack fallback (bucket ${LOCALSTACK_MEDIA_BUCKET} at ${LOCALSTACK_ENDPOINT}). viewUrl is an S3 presigned GET, not a CloudFront signature — see loadMediaDeps for what that cannot prove.`,
  );

  return {
    media: {
      ...signer,
      viewUrl: async (key: string) => {
        try {
          return ok(
            await getSignedUrl(s3, new GetObjectCommand({ Bucket: LOCALSTACK_MEDIA_BUCKET, Key: key }), {
              expiresIn: MEDIA_URL_TTL_SECONDS.view,
            }),
          );
        } catch (cause) {
          const message = cause instanceof Error ? cause.message : 'unknown media error';
          return err(appError(ErrorCode.Internal, `viewUrl: ${message}`));
        }
      },
    },
  };
}

// ─── release #11, B4: S3 on LocalStack, for avatars (D-122) ───────

/**
 * Makes sure the media bucket exists on LocalStack. The init script creates
 * it on a fresh container; a container started before that script existed,
 * or with its volume reset, does not have it, which is why this checks rather
 * than assumes. CORS is NOT set here: `scripts/localstack-init/01-resources.sh`
 * is its one owner, so two writers never overwrite each other's rules.
 *
 * `false` when LocalStack is not running: avatars stay off, and everything
 * else is mounted normally.
 *
 * The S3 client is built and used entirely inside this function, never
 * passed to a service's code, so the root package's own copy of the SDK
 * never meets `@ott/platform`'s (see `createMediaSignerFromEnv`).
 */
async function prepareLocalBucket(): Promise<boolean> {
  try {
    const { CreateBucketCommand, HeadBucketCommand, S3Client } = await import('@aws-sdk/client-s3');
    const s3 = new S3Client({
      endpoint: LOCALSTACK_ENDPOINT,
      region: 'ap-southeast-1',
      forcePathStyle: true,
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    });
    const exists = await s3.send(new HeadBucketCommand({ Bucket: LOCALSTACK_MEDIA_BUCKET })).then(
      () => true,
      () => false,
    );
    if (!exists) {
      await s3.send(
        new CreateBucketCommand({
          Bucket: LOCALSTACK_MEDIA_BUCKET,
          CreateBucketConfiguration: { LocationConstraint: 'ap-southeast-1' },
        }),
      );
    }
    return true;
  } catch (cause) {
    console.warn(
      `[dev-server] S3 on LocalStack (${LOCALSTACK_ENDPOINT}) is not reachable — avatars are off. Run 'make dev-up'.`,
      cause instanceof Error ? cause.message : cause,
    );
    return false;
  }
}

/**
 * D-122 avatars on LocalStack. The public URL is LocalStack's path-style
 * object URL (`http://127.0.0.1:4566/ott-media/avatars/...`), which serves
 * objects without a signature — the local stand-in for CloudFront's
 * unsigned `/avatars/*` behaviour, and loadable by an `<img>` on :5173.
 */
async function loadAvatarDeps(localBucket: boolean) {
  if (!localBucket) return {};
  const { createPublicObjectStoreFromConfig } = await import('@ott/platform/storage');
  return {
    avatars: createPublicObjectStoreFromConfig({
      bucket: LOCALSTACK_MEDIA_BUCKET,
      publicBaseUrl: `${LOCALSTACK_ENDPOINT}/${LOCALSTACK_MEDIA_BUCKET}`,
      endpoint: LOCALSTACK_ENDPOINT,
    }),
  };
}

/**
 * The chat repositories, wired to the pool they are built to receive — same
 * shape as identity's. `connections` (release #7, T5, presence by pull)
 * points at the same LocalStack DynamoDB `make dev-up` already starts —
 * `entrypoints/ws/lambda.ts`'s own client construction is the model this
 * follows, and `CONNECTIONS_TABLE`'s default (`ott-connections`) is what
 * `scripts/localstack-init` provisions.
 */
async function loadChatDeps(
  localBucket: boolean,
  localServiceToken: ServiceTokenConfig,
): Promise<ChatDeps | undefined> {
  try {
    const [
      { createConversationRepository },
      { createMembershipRepository },
      { createMessageRepository },
      { createConnectionRepository },
      { createReactionRepository },
      { createPollRepository },
      { createLinkPreviewCache },
      { createSafeFetcher },
      { createNodeTransport, resolveAll },
      { createReadStateRepository },
      { createConversationPreferenceRepository },
      { createSyncReader },
      { createConversationBrowser },
      { createBlockChecker },
      { createPresencePrivacyReader },
      { createFriendshipChecker },
      { createCommonGroupsReader },
      { createTransactionRunner },
      { createPostgresRateLimiter },
      { CHAT_RATE_DEFAULTS },
      { createIsAdmin },
      { createModerationLog },
      { createModerationReviewRepository },
      { createAiHttpClient },
      { DynamoDBClient },
      { DynamoDBDocumentClient },
      media,
      avatars,
      { findTier1Term, TIER_1_BANNED_TERMS },
      { createBannedTermRepository },
      { createCachedBannedTerms },
    ] = await Promise.all([
      import('@chat/adapters/outbound/store/conversation-repository.js'),
      import('@chat/adapters/outbound/store/membership-repository.js'),
      import('@chat/adapters/outbound/store/message-repository.js'),
      import('@chat/adapters/outbound/connections/connection-repository.js'),
      import('@chat/adapters/outbound/store/reaction-repository.js'),
      import('@chat/adapters/outbound/store/poll-repository.js'),
      import('@chat/adapters/outbound/store/link-preview-cache.js'),
      import('@chat/adapters/outbound/link-preview/safe-fetcher.js'),
      import('@chat/adapters/outbound/link-preview/node-transport.js'),
      import('@chat/adapters/outbound/store/read-state-repository.js'),
      import('@chat/adapters/outbound/store/preference-repository.js'),
      import('@chat/adapters/outbound/store/sync-reader.js'),
      import('@chat/adapters/outbound/store/conversation-browser.js'),
      import('@chat/adapters/outbound/store/block-checker.js'),
      import('@chat/adapters/outbound/store/presence-privacy-reader.js'),
      import('@chat/adapters/outbound/store/friendship-checker.js'),
      import('@chat/adapters/outbound/store/common-groups-reader.js'),
      import('@chat/adapters/outbound/store/transaction-runner.js'),
      import('@ott/platform/postgres'),
      import('@chat/application/rate-rules.js'),
      import('@chat/adapters/outbound/store/is-admin.js'),
      import('@chat/adapters/outbound/store/moderation-log.js'),
      import('@chat/adapters/outbound/store/moderation-review-repository.js'),
      import('@chat/adapters/outbound/ai/ai-http-client.js'),
      import('@aws-sdk/client-dynamodb'),
      import('@aws-sdk/lib-dynamodb'),
      loadMediaDeps(),
      loadAvatarDeps(localBucket),
      import('@moderation/contract/policy.js'),
      import('@chat/adapters/outbound/store/banned-term-repository.js'),
      import('@chat/adapters/outbound/store/banned-term-cache.js'),
    ]);
    const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
    // D-129 — chat's own database, not the Supabase one identity uses.
    const { db } = await serviceDatabase('chat');
    const { createFriendPresenceReader } =
      await import('@chat/adapters/outbound/store/friend-presence-reader.js');
    const { createFriendsOnlineSource } = await import('@chat/application/friends-online-source.js');
    const { readEditWindowMs } = await import('@chat/adapters/inbound/http/config.js');
    const editWindowMs = readEditWindowMs(process.env);
    return {
      conversations: createConversationRepository(db),
      memberships: createMembershipRepository(db),
      messages: createMessageRepository(db),
      // D-121 — group changes and their system messages, one transaction.
      transaction: createTransactionRunner(db),
      // E06 — the per-user limiter on chat.rate_counters, as in the cloud.
      limiter: createPostgresRateLimiter({ db, schema: 'chat', defaults: CHAT_RATE_DEFAULTS }),
      // D-116 tier 1, wired here too. `make dev` rejecting a banned term where
      // the deployed stack also rejects it is the point of this server: the
      // day the two disagree, this file has stopped being the thing that
      // proves the HTTP path ports cleanly.
      policy: { check: findTier1Term },
      // D-187 — the admin's banned terms and their editing routes, wired here too or `make dev` ignores them.
      bannedTerms: createCachedBannedTerms(createBannedTermRepository(db), { nowMs: Date.now }),
      builtInBannedTerms: TIER_1_BANNED_TERMS,
      // Release #7. Both were missing until a click on a reaction answered
      // 500 "reactions store not configured" — the ports are optional on
      // `ChatDeps` so the handlers degrade instead of crashing, and locally
      // they degraded all the way to unusable while the deployed stack was
      // fine. Same shape as the analytics gap above it, and the sixth time
      // this file has been the place nobody updated (F-18).
      reactions: createReactionRepository(db),
      // FR-5.17 / FR-5.16 — wired here too, or a click on a poll or a link answers 500 in `make dev` only.
      polls: createPollRepository(db),
      linkFetcher: createSafeFetcher({ resolve: resolveAll, transport: createNodeTransport() }),
      linkCache: createLinkPreviewCache(db),
      readState: createReadStateRepository(db),
      preferences: createConversationPreferenceRepository(db),
      // D-120 — absent, every direct open/send answers 500 (fails closed).
      blocks: createBlockChecker(db),
      // D-173 — absent, presence for anyone but yourself answers 500 (fails closed).
      presencePrivacy: createPresencePrivacyReader(db),
      // D-159 — absent, every direct open/send answers 500 (fails closed).
      friends: createFriendshipChecker(db),
      commonGroups: createCommonGroupsReader(db),
      sync: createSyncReader(db),
      browse: createConversationBrowser(db),
      connections: createConnectionRepository(dynamo),
      // FR-3.10, D-181 — friends online. Without it the route answers 500, in `make dev` only.
      friendsOnline: createFriendsOnlineSource({
        friends: createFriendPresenceReader(db),
        connections: createConnectionRepository(dynamo),
        clock: systemClock,
      }),
      // D-125 / D-126 — the admin gate and the moderation log.
      isAdmin: createIsAdmin(db),
      moderationLog: createModerationLog(db),
      moderationReviews: createModerationReviewRepository(db),
      aiText: createAiHttpClient({
        baseUrl: process.env['AI_API_BASE_URL'] ?? `http://127.0.0.1:${PORT}`,
        serviceToken: localServiceToken.token,
      }),
      clock: systemClock,
      newId: randomUUID,
      verifyAccessToken,
      // D-153 — the calls kill switch; unset is on, which is what a laptop wants.
      callsEnabled: parseCallsEnabled(process.env['CALLS_ENABLED']),
      // FR-5.12, D-149 — `CHAT_EDIT_WINDOW_MINUTES`, so a demo or a test can shorten the window.
      ...(editWindowMs === undefined ? {} : { editWindowMs }),
      ...media,
      ...avatars,
    };
  } catch (cause) {
    console.warn('[dev-server] could not load chat repositories — its routes are not mounted.', cause);
    return undefined;
  }
}

/**
 * `analytics`'s read side (release #8). Since D-129 it has a database of its
 * own and reads nothing else, so it gets its own pool: `ANALYTICS_DATABASE_URL`,
 * by default the local stand-in's pooler (docker-compose.yml) — transaction
 * mode, as in the cloud.
 *
 * This was missing for a day: release #8 gave `analytics` an HTTP entrypoint
 * and wired it into API Gateway and the deploy matrix, and nobody wired it
 * here — so `/api/v1/analytics/*` answered 404 locally and every figure on
 * the statistics page rendered "Could not load this figure." That is F-18's
 * mechanism again: a new thing added, and a place that consumes it not
 * updated, with no gate between them.
 *
 * Worth keeping in mind what this file is *for*: `docs/plan/compute-migration.md`
 * calls it the container prototype, the thing that demonstrates this code runs
 * outside Lambda. A service missing here is a service that claim has never
 * been tested for.
 */
async function loadAnalyticsDeps(): Promise<AnalyticsDeps | undefined> {
  try {
    const [{ createStatisticsReader }, { createIsAdmin }] = await Promise.all([
      import('@analytics/adapters/outbound/store/statistics.js'),
      import('@analytics/adapters/outbound/store/is-admin.js'),
    ]);
    const { db } = await serviceDatabase('analytics');
    return {
      statistics: createStatisticsReader(db),
      clock: systemClock,
      verifyAccessToken,
      isAdmin: createIsAdmin(db),
    };
  } catch (cause) {
    console.warn('[dev-server] could not load analytics — its routes are not mounted.', cause);
    return undefined;
  }
}

/**
 * notification's HTTP side (D-189, D-193): `POST /devices`, `DELETE /devices/:token`, `GET/PUT
 * /notification-preferences`, over notification's
 * own database. Nothing locally sends a push (the consumer below gets the no-op sender), so a
 * registered device is a row and nothing more; the routes exist so the app's registration call
 * works against `make dev` instead of 404ing.
 */
async function loadNotificationDeps(): Promise<NotificationHttpDeps | undefined> {
  try {
    const { createDeviceRepository } =
      await import('@notification/adapters/outbound/store/device-repository.js');
    const { createPreferenceRepository } =
      await import('@notification/adapters/outbound/store/preference-repository.js');
    const { db } = await serviceDatabase('notification');
    return {
      devices: createDeviceRepository(db),
      preferences: createPreferenceRepository(db),
      clock: systemClock,
      verifyAccessToken,
    };
  } catch (cause) {
    console.warn('[dev-server] could not load notification — its routes are not mounted.', cause);
    return undefined;
  }
}

async function loadAiDeps(localServiceToken: ServiceTokenConfig): Promise<AiDeps | undefined> {
  try {
    const activeProvider = process.env['AI_PROVIDER'] === 'google' ? 'google' : 'openai';
    const [
      { randomUUID },
      { db },
      { resolveModelSelection },
      { createConsentRepository, createResultCacheRepository, createUsageRepository },
      { createDeferredTranscriptionAdapter, ...openAiAdapters },
    ] = await Promise.all([
      import('node:crypto'),
      // D-184 — ai's own database, not the Supabase one identity uses.
      serviceDatabase('ai'),
      import('@ai/domain/index.js'),
      import('@ai/adapters/outbound/store/index.js'),
      import('@ai/adapters/outbound/openai/index.js'),
    ]);

    const resolvedModels = resolveModelSelection(activeProvider, {
      text: process.env['AI_TEXT_MODEL'],
      moderation: process.env['AI_MODERATION_MODEL'],
      embedding: process.env['AI_EMBEDDING_MODEL'],
    });
    if (!resolvedModels.ok) {
      throw new Error(`invalid AI model configuration — ${resolvedModels.error}`);
    }
    const models = resolvedModels.value;

    const providers =
      activeProvider === 'google'
        ? await (async () => {
            const {
              createGoogleEmbeddingAdapter,
              createGoogleGenAiExecutor,
              createGoogleModerationAdapter,
              createGoogleTextAdapter,
            } = await import('@ai/adapters/outbound/google/index.js');
            const executor = createGoogleGenAiExecutor({ apiKey: process.env['GEMINI_API_KEY'] ?? '' });
            return {
              moderationProvider: createGoogleModerationAdapter(executor, models.moderation.id),
              textProvider: createGoogleTextAdapter(
                executor,
                models.text.id,
                models.text.thinkingHeadroomTokens ?? 0,
              ),
              embeddingProvider: createGoogleEmbeddingAdapter(executor, models.embedding.id),
            };
          })()
        : (() => {
            const executor = openAiAdapters.createHttpExecutor({
              apiKey: process.env['OPENAI_API_KEY'] ?? '',
            });
            return {
              moderationProvider: openAiAdapters.createModerationAdapter(executor, models.moderation.id),
              textProvider: openAiAdapters.createTextAdapter(executor, models.text.id),
              embeddingProvider: openAiAdapters.createEmbeddingAdapter(executor, models.embedding.id),
            };
          })();

    return {
      featureFlags: {
        isFeatureEnabled: async (feature) => {
          if (process.env['AI_KILL_SWITCH_GLOBAL'] === 'true') return false;
          return process.env[`AI_KILL_SWITCH_${feature.toUpperCase()}`] !== 'true';
        },
      },
      consentStore: createConsentRepository(db),
      usageStore: createUsageRepository(db, systemClock),
      resultCache: createResultCacheRepository(db, systemClock),
      ...providers,
      transcriptionProvider: createDeferredTranscriptionAdapter(),
      provider: activeProvider,
      models,
      clock: systemClock,
      newId: randomUUID,
      verifyAccessToken,
      serviceToken: localServiceToken,
    };
  } catch (cause) {
    console.warn('[dev-server] could not load ai — its routes are not mounted.', cause);
    return undefined;
  }
}

/**
 * The databases of the services that have one of their own (D-129). Locally
 * they are the stand-ins in docker-compose.yml, reached through their pooler —
 * transaction mode, as in the cloud. `<SERVICE>_DATABASE_URL` overrides.
 */
const SERVICE_DATABASES = {
  chat: { env: 'CHAT_DATABASE_URL', local: 'postgresql://chat_owner:local@127.0.0.1:54439/chat' },
  analytics: {
    env: 'ANALYTICS_DATABASE_URL',
    local: 'postgresql://analytics_owner:local@127.0.0.1:54439/analytics',
  },
  // D-184
  notification: {
    env: 'NOTIFICATION_DATABASE_URL',
    local: 'postgresql://notification_owner:local@127.0.0.1:54439/notification',
  },
  ai: { env: 'AI_DATABASE_URL', local: 'postgresql://ai_owner:local@127.0.0.1:54439/ai' },
} as const;
const serviceDatabases = new Map<string, { readonly db: Database; readonly sql: Sql }>();
async function serviceDatabase(service: keyof typeof SERVICE_DATABASES) {
  let opened = serviceDatabases.get(service);
  if (opened === undefined) {
    const { openDatabase } = await import('@ott/platform/postgres');
    const { env, local } = SERVICE_DATABASES[service];
    opened = openDatabase(process.env[env] ?? local);
    serviceDatabases.set(service, opened);
  }
  return opened;
}

/** The slice of an SQS consumer's handler the local bus needs. */
type LocalConsumer = (event: {
  Records: { messageId: string; body: string; attributes: { ApproximateReceiveCount: string } }[];
}) => Promise<{ batchItemFailures: readonly unknown[] }>;

/**
 * The event bus and the outbox relay (D-130), in-process. In the cloud a
 * scheduled Lambda per service drains its outbox to SNS, and SQS hands each
 * event to every consumer. Locally this does the same in miniature: every few
 * seconds `identity.outbox` (Supabase) and `chat.outbox` (chat's own database)
 * are drained into a **queue per consumer**, and a worker hands each queue's
 * records to its consumer — same relay code, same consumer code.
 *
 * Queues, not direct calls, since D-147: a consumer now publishes (the account
 * deletion step reports), and identity's consumer writes the Supabase database
 * the relay is reading inside a transaction on its one connection (`max: 1`).
 * Calling it from inside the relay would wait for a connection the relay holds.
 * A queue also retries like SQS does: a refused record is redelivered with
 * `ApproximateReceiveCount` counting up, and dropped after three — the DLQ.
 */
async function startLocalOutboxRelay(localBucket: boolean): Promise<void> {
  try {
    const [
      { relayOutbox, sql: identitySql, db: identityDb },
      analyticsSqs,
      { createAnalyticsWriter },
      { createDirectoryWriter: createAnalyticsDirectory },
      { createAccountErasure: createAnalyticsErasure },
      chatSqs,
      { createDirectoryWriter: createChatDirectory },
      { createAccountErasureStore },
      { createTransactionRunner },
      { createConnectionRepository },
      { DynamoDBClient },
      { DynamoDBDocumentClient },
      identitySqs,
      { createAccountDeletionRepository },
      notificationSqs,
      { createEventStore },
      { createNotificationRepository },
      { createAccountErasure: createNotificationErasure },
      { createDeviceRepository: createNotificationDevices },
      { createPreferenceRepository: createNotificationPreferences },
      { noopPushSender },
      { noopWebPushSender },
    ] = await Promise.all([
      import('@ott/platform/postgres'),
      import('@analytics/entrypoints/sqs/main.js'),
      import('@analytics/adapters/outbound/store/analytics-writer.js'),
      import('@analytics/adapters/outbound/store/directory-writer.js'),
      import('@analytics/adapters/outbound/store/account-erasure.js'),
      import('@chat/entrypoints/sqs/main.js'),
      import('@chat/adapters/outbound/store/directory-writer.js'),
      import('@chat/adapters/outbound/store/account-erasure-store.js'),
      import('@chat/adapters/outbound/store/transaction-runner.js'),
      import('@chat/adapters/outbound/connections/connection-repository.js'),
      import('@aws-sdk/client-dynamodb'),
      import('@aws-sdk/lib-dynamodb'),
      import('@identity/entrypoints/sqs/main.js'),
      import('@identity/adapters/outbound/store/account-deletion-repository.js'),
      import('@notification/entrypoints/sqs/main.js'),
      import('@notification/adapters/outbound/store/event-store.js'),
      import('@notification/adapters/outbound/store/notification-repository.js'),
      import('@notification/adapters/outbound/store/account-erasure.js'),
      import('@notification/adapters/outbound/store/device-repository.js'),
      import('@notification/adapters/outbound/store/preference-repository.js'),
      import('@notification/adapters/outbound/push/fcm-sender.js'),
      import('@notification/adapters/outbound/push/web-push-sender.js'),
    ]);
    const analytics = await serviceDatabase('analytics');
    const chat = await serviceDatabase('chat');
    // D-184 — notification's own database; it reads no table of identity's.
    const notification = await serviceDatabase('notification');

    interface Queued {
      readonly messageId: string;
      readonly body: string;
      attempt: number;
    }
    const queues = new Map<string, { handle: LocalConsumer; pending: Queued[] }>();
    /** What an SNS publish does: every consumer's queue gets the event. */
    const publish = (event: { readonly type: string; readonly eventId?: unknown }): void => {
      const body = JSON.stringify(event);
      for (const queue of queues.values()) {
        queue.pending.push({ messageId: randomUUID(), body, attempt: 1 });
      }
    };
    /** Consumers report an account-deletion step by publishing, as `createTopicPublisherFromArn` does. */
    const reporter = {
      report: async (event: { readonly type: string }) => {
        publish(event);
        return ok(undefined);
      },
    };

    queues.set('analytics', {
      handle: analyticsSqs.createHandler({
        analytics: createAnalyticsWriter(analytics.db),
        directory: createAnalyticsDirectory(analytics.db),
        deletion: { erasure: createAnalyticsErasure(analytics.db), reporter, clock: systemClock },
      }),
      pending: [],
    });
    queues.set('chat', {
      handle: chatSqs.createHandler({
        directory: createChatDirectory(chat.db),
        deletion: {
          // No `events`: locally nothing fans a chat message out, so the "left" lines
          // an erased account's groups get are stored and read on the next fetch.
          transaction: createTransactionRunner(chat.db),
          erasure: createAccountErasureStore(chat.db),
          connections: createConnectionRepository(
            DynamoDBDocumentClient.from(
              // LocalStack's table, explicitly: with no endpoint the SDK reaches for real AWS.
              new DynamoDBClient({
                endpoint: LOCALSTACK_ENDPOINT,
                region: 'ap-southeast-1',
                credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
              }),
            ),
          ),
          reporter,
          clock: systemClock,
        },
      }),
      pending: [],
    });
    const notificationEvents = createEventStore(notification.db);
    queues.set('notification', {
      handle: notificationSqs.createHandler({
        events: notificationEvents,
        notifications: createNotificationRepository(notification.db),
        clock: systemClock,
        deletion: { erasure: createNotificationErasure(notification.db), reporter, clock: systemClock },
        // D-189 — locally nobody is "online" and nothing is sent: there is no FCM project here.
        push: {
          events: notificationEvents,
          devices: createNotificationDevices(notification.db),
          preferences: createNotificationPreferences(notification.db),
          online: { whoIsOnline: async () => ok(new Set<string>()) },
          sender: noopPushSender,
          webPush: noopWebPushSender,
          clock: systemClock,
        },
      }),
      pending: [],
    });
    queues.set('identity', {
      handle: identitySqs.createHandler({
        deletions: createAccountDeletionRepository(identityDb),
        clock: systemClock,
      }),
      pending: [],
    });
    if (localBucket) {
      const [{ createObjectPurgerFromConfig }, mediaSqs] = await Promise.all([
        import('@ott/platform/storage'),
        import('@media/entrypoints/sqs/main.js'),
      ]);
      queues.set('media', {
        handle: mediaSqs.createHandler({
          objects: createObjectPurgerFromConfig({
            bucket: LOCALSTACK_MEDIA_BUCKET,
            endpoint: LOCALSTACK_ENDPOINT,
          }),
          reporter,
          clock: systemClock,
        }),
        pending: [],
      });
    } else {
      console.warn('[dev-server] no LocalStack bucket — the media step of an account deletion never runs.');
    }

    const deliver = async (event: { eventId: string; payload: unknown }): Promise<void> => {
      publish(event.payload as { type: string });
    };

    /** SQS in miniature: one delivery per record per tick; a refusal is retried, the third is the DLQ. */
    const MAX_DELIVERIES = 3;
    let draining = false;
    const drain = async (): Promise<void> => {
      if (draining) return;
      draining = true;
      try {
        for (const [name, queue] of queues) {
          const batch = queue.pending.splice(0, queue.pending.length);
          for (const record of batch) {
            let refused = true;
            try {
              const result = await queue.handle({
                Records: [
                  {
                    messageId: record.messageId,
                    body: record.body,
                    attributes: { ApproximateReceiveCount: String(record.attempt) },
                  },
                ],
              });
              refused = result.batchItemFailures.length > 0;
            } catch (cause) {
              console.warn(`[dev-server] ${name} consumer threw:`, cause);
            }
            if (!refused) continue;
            if (record.attempt >= MAX_DELIVERIES) {
              console.warn(
                `[dev-server] ${name} gave up on a record after ${MAX_DELIVERIES} deliveries (DLQ).`,
              );
            } else {
              queue.pending.push({ ...record, attempt: record.attempt + 1 });
            }
          }
        }
      } finally {
        draining = false;
      }
    };

    let relaying = false;
    setInterval(() => {
      void drain();
      if (relaying) return;
      relaying = true;
      Promise.all([relayOutbox(identitySql, 'identity', deliver), relayOutbox(chat.sql, 'chat', deliver)])
        .catch((cause: unknown) => console.warn('[dev-server] outbox relay:', cause))
        .finally(() => {
          relaying = false;
        });
    }, 1000).unref();
  } catch (cause) {
    console.warn('[dev-server] outbox relay not started.', cause);
  }
}

async function buildMounts(localBucket: boolean): Promise<readonly ServiceMount[]> {
  const mounts: ServiceMount[] = [];

  const localServiceToken: ServiceTokenConfig = readServiceTokenConfig(process.env) ?? {
    headerName: SERVICE_TOKEN_HEADER,
    token: randomUUID(),
  };

  const identityDeps = await loadIdentityDeps(localBucket);
  if (identityDeps !== undefined) mounts.push(serviceMount(identityApp, identityDeps));

  const chatDeps = await loadChatDeps(localBucket, localServiceToken);
  if (chatDeps !== undefined) mounts.push(serviceMount(chatApp, chatDeps));

  const analyticsDeps = await loadAnalyticsDeps();
  if (analyticsDeps !== undefined) mounts.push(serviceMount(analyticsApp, analyticsDeps));

  const notificationDeps = await loadNotificationDeps();
  if (notificationDeps !== undefined) mounts.push(serviceMount(notificationApp, notificationDeps));

  const aiDeps = await loadAiDeps(localServiceToken);
  if (aiDeps !== undefined) mounts.push(serviceMount(aiApp, aiDeps));

  return mounts;
}

async function main(): Promise<void> {
  const app = express();
  app.use(express.json());

  const localBucket = await prepareLocalBucket();
  const mounts = await buildMounts(localBucket);
  if (mounts.length === 0) {
    console.warn('[dev-server] no service was mounted — check the warnings above.');
  }
  mount(app, mounts);
  await startLocalOutboxRelay(localBucket);

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'no such route' } });
  });
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Express identifies an error handler by arity (4 params).
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[dev-server] unhandled error', error);
    res.status(500).json({ error: { code: 'INTERNAL', message: 'internal error' } });
  });

  const server = app.listen(PORT, () => {
    console.warn(`[dev-server] listening on http://127.0.0.1:${PORT}`);
  });

  // FR-14, D-153 — a socket for typing and calls, so they can be run without AWS. On by
  // default, so `make dev` and the e2e suite have it with nothing to remember; `DEV_WS=0`
  // turns it off (the world every other e2e spec was first written in).
  if (process.env['DEV_WS'] !== '0') {
    const [{ attachDevSocket }, { db }] = await Promise.all([
      import('./dev-socket.js'),
      serviceDatabase('chat'),
    ]);
    attachDevSocket(server, db);
  }
}

main().catch((cause: unknown) => {
  console.error('[dev-server] failed to start', cause);
  process.exitCode = 1;
});
