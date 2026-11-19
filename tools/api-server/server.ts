import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { appError, ErrorCode, invalid } from '@ott/kernel';
import {
  errorResponse,
  handleRequest,
  matchRoute,
  stripBasePath,
  type HttpApp,
  type HttpMethod,
  type HttpResponse,
  type RawRequest,
} from '@ott/platform/http';

/**
 * A service mounted on the container. `Deps` is closed over by `serve`, so mounts of
 * different services share one list without a cast.
 *
 * `owns` decides dispatch, not `basePath`: AGENTS rule 13 puts every service on the
 * same `/api/v1`, so two mounts differ only in their route tables. API Gateway tells
 * them apart in production because each route is its own Lambda; this process asks
 * each app whether the path is one of its routes. (`tools/dev-server` does the same.)
 */
export interface ServiceMount {
  readonly owns: (method: HttpMethod, path: string) => boolean;
  readonly serve: (raw: RawRequest) => Promise<HttpResponse>;
}

export function serviceMount<Deps>(
  app: HttpApp<Deps>,
  deps: Deps,
  onUnexpected: (cause: unknown) => void,
): ServiceMount {
  return {
    owns: (method, path) => {
      const stripped = stripBasePath(app, path);
      return stripped !== undefined && matchRoute(app.routes, method, stripped) !== undefined;
    },
    serve: (raw) => handleRequest(app, deps, raw, onUnexpected),
  };
}

/** 1 MB: nothing here takes more than JSON, and API Gateway caps a payload at 10 MB anyway. */
const MAX_BODY_BYTES = 1_000_000;

/** A repeated header keeps its first value; an absent one is absent. */
const collapseHeaders = (headers: IncomingMessage['headers']): Record<string, string | undefined> => {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(headers)) {
    out[key] = Array.isArray(value) ? value[0] : value;
  }
  return out;
};

/** API Gateway's HTTP API joins a repeated query key with commas; so does this. */
const readQuery = (url: URL): Record<string, string | undefined> => {
  const out: Record<string, string | undefined> = {};
  for (const key of new Set(url.searchParams.keys())) {
    out[key] = url.searchParams.getAll(key).join(',');
  }
  return out;
};

const readBody = (req: IncomingMessage): Promise<string | 'too-large'> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        resolve('too-large');
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

function send(res: ServerResponse, response: HttpResponse): void {
  const headers: Record<string, string> = { ...(response.headers ?? {}) };
  if (response.body === undefined) {
    res.writeHead(response.status, headers).end();
    return;
  }
  if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
    headers['content-type'] = 'application/json';
  }
  res.writeHead(response.status, headers).end(JSON.stringify(response.body));
}

export interface ApiServerOptions {
  readonly mounts: readonly ServiceMount[];
  readonly onUnexpected: (cause: unknown) => void;
}

export interface ApiServer {
  readonly server: Server;
  /** `/healthz` answers 503, no new connections, resolves when requests in flight are done. */
  readonly drain: () => Promise<void>;
}

/**
 * The container's front door: the same `handleRequest` the Lambda entrypoints call,
 * behind `node:http`. Express is not used: nothing here needs it, and the bundle stays small.
 *
 * `/healthz` never touches a database. The orchestrator calls it every few seconds, and a
 * probe that opened a connection would keep a scale-to-zero Neon compute awake.
 */
export function createApiServer({ mounts, onUnexpected }: ApiServerOptions): ApiServer {
  let draining = false;

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://localhost');

      if (url.pathname === '/healthz') {
        send(
          res,
          draining ? { status: 503, body: { status: 'draining' } } : { status: 200, body: { status: 'ok' } },
        );
        return;
      }

      const method = (req.method ?? 'GET').toLowerCase() as HttpMethod;
      const owner = mounts.find((m) => m.owns(method, url.pathname));
      if (owner === undefined) {
        send(res, errorResponse(appError(ErrorCode.NotFound, 'unknown route')));
        return;
      }

      const text = await readBody(req);
      if (text === 'too-large') {
        send(res, errorResponse(invalid('request body is too large')));
        return;
      }
      let body: unknown;
      if (text.length > 0) {
        try {
          body = JSON.parse(text) as unknown;
        } catch {
          send(res, errorResponse(invalid('request body is not valid JSON')));
          return;
        }
      }

      send(
        res,
        await owner.serve({
          method: req.method ?? 'GET',
          path: url.pathname,
          headers: collapseHeaders(req.headers),
          query: readQuery(url),
          body,
        }),
      );
    })().catch((cause: unknown) => {
      onUnexpected(cause);
      if (!res.headersSent) send(res, errorResponse(appError(ErrorCode.Internal, 'internal error')));
      else res.end();
    });
  });

  // Longer than any idle timeout on the path in (API Gateway's VPC Link), so the
  // server never closes a connection the other side is about to reuse.
  server.keepAliveTimeout = 75_000;
  server.headersTimeout = 80_000;

  return {
    server,
    drain: () => {
      draining = true;
      return new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeIdleConnections();
      });
    },
  };
}
