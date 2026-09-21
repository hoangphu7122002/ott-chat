import { deleteContact, getContacts, getMe, getUsers, patchMe, postContacts } from './handlers.js';
import type { HttpHandler } from './contract.js';

export type HttpMethod = 'get' | 'patch' | 'post' | 'delete';

export interface Route {
  readonly method: HttpMethod;
  /** Express-style path, relative to the service's `/api/v1` mount point. */
  readonly path: string;
  readonly handler: HttpHandler;
}

/**
 * The six routes (ticket table), in one place. `scripts/dev-server` mounts
 * this list generically — adding a second service there is "import its
 * routes, loop the same way" rather than a rewrite. `entrypoints/http` uses
 * `matchRoute` below to do the same dispatch without Express, since
 * `services/identity` does not (and must not) depend on it.
 */
export const identityRoutes: readonly Route[] = [
  { method: 'get', path: '/me', handler: getMe },
  { method: 'patch', path: '/me', handler: patchMe },
  { method: 'get', path: '/users', handler: getUsers },
  { method: 'get', path: '/contacts', handler: getContacts },
  { method: 'post', path: '/contacts', handler: postContacts },
  { method: 'delete', path: '/contacts/:id', handler: deleteContact },
];

export interface MatchedRoute {
  readonly route: Route;
  readonly params: Readonly<Record<string, string>>;
}

/** `/contacts/:id` → segments `['contacts', ':id']`, matched positionally. */
function segmentsOf(path: string): readonly string[] {
  return path.split('/').filter((segment) => segment.length > 0);
}

/**
 * Matches a method + path (already stripped of any `/api/v1` prefix and query
 * string) against `identityRoutes`. Framework-agnostic on purpose: the Lambda
 * entrypoint has no Express router to lean on.
 */
export function matchRoute(
  method: HttpMethod,
  path: string,
  routes: readonly Route[] = identityRoutes,
): MatchedRoute | undefined {
  const requestSegments = segmentsOf(path);

  for (const route of routes) {
    if (route.method !== method) continue;

    const routeSegments = segmentsOf(route.path);
    if (routeSegments.length !== requestSegments.length) continue;

    const params: Record<string, string> = {};
    const isMatch = routeSegments.every((segment, index) => {
      const requestSegment = requestSegments[index] as string;
      if (segment.startsWith(':')) {
        params[segment.slice(1)] = decodeURIComponent(requestSegment);
        return true;
      }
      return segment === requestSegment;
    });

    if (isMatch) return { route, params };
  }

  return undefined;
}
