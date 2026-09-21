import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import { systemClock } from '@ott/kernel';
import { verifyAccessToken } from '@ott/platform';
import type {
  HttpDeps,
  HttpRequest,
  HttpResponse,
} from '../../services/identity/internal/adapters/inbound/http/contract.js';
import { identityRoutes, type Route } from '../../services/identity/internal/adapters/inbound/http/router.js';

/**
 * The whole system on the host, no AWS (ADR-004): each service's routes get
 * mounted straight onto one Express app, and each handler is called
 * directly — no emulated Lambda runtime (D-86). Adding a second service is
 * "load its repositories, push a `ServiceMount`, loop" — see `main()`.
 */
const PORT = 3000;

interface ServiceMount {
  readonly prefix: string;
  readonly routes: readonly Route[];
  readonly deps: HttpDeps;
}

/** A repeated header/query value collapses to its first entry; anything else is absent. */
function collapseToString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

function normalizeHeaders(headers: Request['headers']): Record<string, string | undefined> {
  const result: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(headers)) result[key] = collapseToString(value);
  return result;
}

function normalizeQuery(query: Request['query']): Record<string, string | undefined> {
  const result: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(query)) result[key] = collapseToString(value);
  return result;
}

function normalizeParams(params: Request['params']): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    const collapsed = collapseToString(value);
    if (collapsed !== undefined) result[key] = collapsed;
  }
  return result;
}

function toHttpRequest(req: Request): HttpRequest {
  return {
    headers: normalizeHeaders(req.headers),
    params: normalizeParams(req.params),
    query: normalizeQuery(req.query),
    body: req.body as unknown,
  };
}

function sendResponse(res: Response, response: HttpResponse): void {
  if (response.body === undefined) {
    res.status(response.status).end();
    return;
  }
  res.status(response.status).json(response.body);
}

function mount(app: Express, { prefix, routes, deps }: ServiceMount): void {
  for (const route of routes) {
    app[route.method](`${prefix}${route.path}`, (req: Request, res: Response, next: NextFunction) => {
      route.handler(deps, toHttpRequest(req)).then(
        (response) => sendResponse(res, response),
        (cause: unknown) => next(cause),
      );
    });
  }
}

/**
 * `services/identity/internal/adapters/outbound/postgres/**` is ticket #5's
 * file scope, not this ticket's — and as of this ticket, it does not exist
 * in this clone yet. Loading it dynamically (rather than a static import)
 * means the rest of the dev server — and every other service mounted here —
 * still starts even if one service's outbound adapter isn't built yet;
 * that service's routes just don't get mounted, loudly, once.
 */
async function loadIdentityRepositories(): Promise<Pick<HttpDeps, 'profiles' | 'contacts'> | undefined> {
  try {
    const [profileModule, contactModule] = await Promise.all([
      import('../../services/identity/internal/adapters/outbound/postgres/profile-repository.js'),
      import('../../services/identity/internal/adapters/outbound/postgres/contact-repository.js'),
    ]);
    const ProfileRepository = (profileModule as { PostgresProfileRepository: new () => HttpDeps['profiles'] })
      .PostgresProfileRepository;
    const ContactRepository = (contactModule as { PostgresContactRepository: new () => HttpDeps['contacts'] })
      .PostgresContactRepository;
    return { profiles: new ProfileRepository(), contacts: new ContactRepository() };
  } catch (cause) {
    console.warn(
      '[dev-server] services/identity/internal/adapters/outbound/postgres/* not found — ' +
        "identity routes will not be mounted. That directory is ticket #5's file scope; " +
        'once it lands, `pnpm dev` will pick it up with no change here.',
      cause,
    );
    return undefined;
  }
}

async function buildMounts(): Promise<readonly ServiceMount[]> {
  const mounts: ServiceMount[] = [];

  const identityRepositories = await loadIdentityRepositories();
  if (identityRepositories !== undefined) {
    mounts.push({
      prefix: '/api/v1',
      routes: identityRoutes,
      deps: { ...identityRepositories, clock: systemClock, verifyAccessToken },
    });
  }

  // A second service is exactly this, repeated:
  //   const chatRepositories = await loadChatRepositories();
  //   if (chatRepositories !== undefined) mounts.push({ prefix: '/api/v1', routes: chatRoutes, deps: {...} });

  return mounts;
}

async function main(): Promise<void> {
  const app = express();
  app.use(express.json());

  const mounts = await buildMounts();
  if (mounts.length === 0) {
    console.warn('[dev-server] no service was mounted — check the warnings above.');
  }
  for (const serviceMount of mounts) mount(app, serviceMount);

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
