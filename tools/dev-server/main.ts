import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import { systemClock } from '@ott/kernel';
import { verifyAccessToken } from '@ott/platform';
import {
  handleRequest,
  matchRoute,
  stripBasePath,
  type HttpApp,
  type HttpMethod,
  type HttpResponse,
  type RawRequest,
} from '@ott/platform/http';
import { identityApp } from '@identity/adapters/inbound/http/routes.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';
import { chatApp } from '@chat/adapters/inbound/http/routes.js';
import { analyticsApp } from '@analytics/adapters/inbound/http/routes.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import type { AnalyticsDeps } from '@analytics/adapters/inbound/http/types.js';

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
const PORT = 3000;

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
async function loadIdentityDeps(): Promise<IdentityDeps | undefined> {
  try {
    const [{ createProfileRepository }, { createContactRepository }, { db }] = await Promise.all([
      import('@identity/adapters/outbound/store/profile-repository.js'),
      import('@identity/adapters/outbound/store/contact-repository.js'),
      import('@ott/platform/postgres'),
    ]);
    return {
      profiles: createProfileRepository(db),
      contacts: createContactRepository(db),
      clock: systemClock,
      verifyAccessToken,
    };
  } catch (cause) {
    console.warn('[dev-server] could not load identity repositories — its routes are not mounted.', cause);
    return undefined;
  }
}

/**
 * Release #6 — media, gated on the same four variables `entrypoints/http/lambda.ts`
 * reads (absent means `media` is simply not on `ChatDeps`, same as there). The one
 * difference: the S3 client points at LocalStack (`make dev-up`) rather than real
 * AWS, since nothing deployed this environment's bucket for the SDK to find on
 * its own — `createMediaSignerFromEnv`'s `endpoint` option is exactly this
 * override, and building the client *inside* that call (rather than importing
 * `@aws-sdk/client-s3` here to build one) is deliberate: this file is part of
 * the workspace root package, which resolves that dependency on its own, and a
 * second copy of the same package is not guaranteed to be the same version as
 * the one `@ott/chat` resolves — see the comment on `createMediaSignerFromEnv`
 * itself for the type error that follows from getting this wrong.
 */
async function loadMediaDeps() {
  const bucket = process.env['MEDIA_BUCKET'];
  const cdnDomain = process.env['MEDIA_CDN_DOMAIN'];
  const keyPairId = process.env['MEDIA_CF_KEY_PAIR_ID'];
  const privateKeyB64 = process.env['MEDIA_CF_PRIVATE_KEY_B64'];
  if (
    bucket === undefined ||
    cdnDomain === undefined ||
    keyPairId === undefined ||
    privateKeyB64 === undefined
  ) {
    return {};
  }

  const { createMediaSignerFromEnv } = await import('@chat/adapters/outbound/media/media-signer.js');
  return {
    media: createMediaSignerFromEnv(
      {
        bucket,
        cdnDomain,
        keyPairId,
        privateKey: Buffer.from(privateKeyB64, 'base64').toString('utf8'),
      },
      { endpoint: 'http://127.0.0.1:4566' },
    ),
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
async function loadChatDeps(): Promise<ChatDeps | undefined> {
  try {
    const [
      { createConversationRepository },
      { createMembershipRepository },
      { createMessageRepository },
      { createConnectionRepository },
      { createReactionRepository },
      { createReadStateRepository },
      { createUserDirectory },
      { createSyncReader },
      { createUnreadCounter },
      { DynamoDBClient },
      { DynamoDBDocumentClient },
      { db },
      media,
      { findTier1Term },
    ] = await Promise.all([
      import('@chat/adapters/outbound/store/conversation-repository.js'),
      import('@chat/adapters/outbound/store/membership-repository.js'),
      import('@chat/adapters/outbound/store/message-repository.js'),
      import('@chat/adapters/outbound/connections/connection-repository.js'),
      import('@chat/adapters/outbound/store/reaction-repository.js'),
      import('@chat/adapters/outbound/store/read-state-repository.js'),
      import('@chat/adapters/outbound/store/user-directory.js'),
      import('@chat/adapters/outbound/store/sync-reader.js'),
      import('@chat/adapters/outbound/store/unread-counter.js'),
      import('@aws-sdk/client-dynamodb'),
      import('@aws-sdk/lib-dynamodb'),
      import('@ott/platform/postgres'),
      loadMediaDeps(),
      import('@moderation/contract/policy.js'),
    ]);
    const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
    return {
      conversations: createConversationRepository(db),
      memberships: createMembershipRepository(db),
      messages: createMessageRepository(db),
      // D-116 tier 1, wired here too. `make dev` rejecting a banned term where
      // the deployed stack also rejects it is the point of this server: the
      // day the two disagree, this file has stopped being the thing that
      // proves the HTTP path ports cleanly.
      policy: { check: findTier1Term },
      // Release #7. Both were missing until a click on a reaction answered
      // 500 "reactions store not configured" — the ports are optional on
      // `ChatDeps` so the handlers degrade instead of crashing, and locally
      // they degraded all the way to unusable while the deployed stack was
      // fine. Same shape as the analytics gap above it, and the sixth time
      // this file has been the place nobody updated (F-18).
      reactions: createReactionRepository(db),
      readState: createReadStateRepository(db),
      directory: createUserDirectory(db),
      sync: createSyncReader(db),
      unread: createUnreadCounter(db),
      connections: createConnectionRepository(dynamo),
      clock: systemClock,
      verifyAccessToken,
      ...media,
    };
  } catch (cause) {
    console.warn('[dev-server] could not load chat repositories — its routes are not mounted.', cause);
    return undefined;
  }
}

/**
 * `analytics`'s read side (release #8). It reads its own rollup tables plus
 * two it does not own (`chat.conversations`, `identity.profiles` — D-06
 * allows a cross-schema read), so the one pool is all it needs.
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
    const [{ createStatisticsReader }, { db }] = await Promise.all([
      import('@analytics/adapters/outbound/store/statistics.js'),
      import('@ott/platform/postgres'),
    ]);
    return {
      statistics: createStatisticsReader(db),
      clock: systemClock,
      verifyAccessToken,
    };
  } catch (cause) {
    console.warn('[dev-server] could not load analytics — its routes are not mounted.', cause);
    return undefined;
  }
}

async function buildMounts(): Promise<readonly ServiceMount[]> {
  const mounts: ServiceMount[] = [];

  const identityDeps = await loadIdentityDeps();
  if (identityDeps !== undefined) mounts.push(serviceMount(identityApp, identityDeps));

  const chatDeps = await loadChatDeps();
  if (chatDeps !== undefined) mounts.push(serviceMount(chatApp, chatDeps));

  const analyticsDeps = await loadAnalyticsDeps();
  if (analyticsDeps !== undefined) mounts.push(serviceMount(analyticsApp, analyticsDeps));

  return mounts;
}

async function main(): Promise<void> {
  const app = express();
  app.use(express.json());

  const mounts = await buildMounts();
  if (mounts.length === 0) {
    console.warn('[dev-server] no service was mounted — check the warnings above.');
  }
  mount(app, mounts);

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'no such route' } });
  });
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Express identifies an error handler by arity (4 params).
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[dev-server] unhandled error', error);
    res.status(500).json({ error: { code: 'INTERNAL', message: 'internal error' } });
  });

  app.listen(PORT, () => {
    console.warn(`[dev-server] listening on http://127.0.0.1:${PORT}`);
  });
}

main().catch((cause: unknown) => {
  console.error('[dev-server] failed to start', cause);
  process.exitCode = 1;
});
