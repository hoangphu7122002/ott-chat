import { invalid } from '@ott/kernel';
import { errorResponse } from './respond.js';
import type { HttpApp, HttpMethod, Route } from './types.js';

export interface MatchedRoute<Deps> {
  readonly route: Route<Deps>;
  readonly params: Readonly<Record<string, string>>;
}

const segmentsOf = (path: string): readonly string[] =>
  path.split('/').filter((segment) => segment.length > 0);

const isDynamic = (segment: string): boolean => segment.startsWith(':');

/**
 * Static segments are tried before dynamic ones, so `/contacts/me` is reachable
 * even when `/contacts/:id` is declared first. Without this the order of a route
 * table silently decides behaviour — which is survivable at six routes and is not
 * at six services.
 */
const specificity = (path: string): number => segmentsOf(path).filter((s) => !isDynamic(s)).length;

const sortRoutes = <Deps>(routes: readonly Route<Deps>[]): readonly Route<Deps>[] =>
  [...routes].sort((a, b) => specificity(b.path) - specificity(a.path));

/**
 * Rejects a route table that cannot behave predictably, **at module load** rather
 * than on the request that happens to hit the ambiguity. Two shapes are refused:
 * the same method and path twice, and two paths that differ only in which segment
 * is dynamic (`/a/:x/b` against `/a/:y/b`), which no ordering can disambiguate.
 */
export function assertRoutesAreUnambiguous<Deps>(routes: readonly Route<Deps>[]): void {
  const seen = new Map<string, string>();

  for (const route of routes) {
    const exact = `${route.method} ${route.path}`;
    const shape = `${route.method} ${segmentsOf(route.path)
      .map((s) => (isDynamic(s) ? ':' : s))
      .join('/')}`;

    const clash = seen.get(shape);
    if (clash !== undefined) {
      throw new Error(
        `ambiguous route table: "${exact}" cannot be told apart from "${clash}" — ` +
          'two routes with the same shape always resolve to whichever is declared first',
      );
    }
    seen.set(shape, exact);
  }
}

/**
 * Matches a method and path against a table. Framework-agnostic on purpose: a
 * Lambda entrypoint has no Express router to lean on.
 *
 * The scan is linear, and deliberately stays that way. Fifteen routes is a few
 * dozen string comparisons against a request that is about to touch a database —
 * a prefix tree here would optimise the part that costs nothing.
 */
export function matchRoute<Deps>(
  routes: readonly Route<Deps>[],
  method: HttpMethod,
  path: string,
): MatchedRoute<Deps> | undefined {
  const requestSegments = segmentsOf(path);

  for (const route of sortRoutes(routes)) {
    if (route.method !== method) continue;

    const routeSegments = segmentsOf(route.path);
    if (routeSegments.length !== requestSegments.length) continue;

    const params: Record<string, string> = {};
    const matched = routeSegments.every((segment, index) => {
      const requestSegment = requestSegments[index];
      if (requestSegment === undefined) return false;
      if (isDynamic(segment)) {
        params[segment.slice(1)] = decodeURIComponent(requestSegment);
        return true;
      }
      return segment === requestSegment;
    });

    if (matched) return { route, params };
  }

  return undefined;
}

/** Strips an app's `basePath` from a request path, or reports that it does not belong. */
export function stripBasePath<Deps>(app: HttpApp<Deps>, path: string): string | undefined {
  if (!path.startsWith(app.basePath)) return undefined;
  const rest = path.slice(app.basePath.length);
  return rest.startsWith('/') || rest.length === 0 ? rest || '/' : undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Every path parameter in this API names a row by its id, and every id is a
 * UUID. A segment that is not one cannot name anything, so it is a 400 here —
 * before it reaches a `uuid` column and comes back from Postgres as a 500
 * carrying the failed query (W-11). Shape only, like `parseWith`: whether the
 * row exists, or is the caller's to see, stays the handler's question.
 */
export function requireUuidParams<Deps>(routes: readonly Route<Deps>[]): readonly Route<Deps>[] {
  return routes.map((route) => ({
    ...route,
    handler: async (deps, request) => {
      for (const [name, value] of Object.entries(request.params)) {
        if (!UUID.test(value)) return errorResponse(invalid(`${name} is not a valid id`));
      }
      return route.handler(deps, request);
    },
  }));
}
