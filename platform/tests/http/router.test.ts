import { describe, expect, it } from 'vitest';
import {
  assertRoutesAreUnambiguous,
  matchRoute,
  requireUuidParams,
  stripBasePath,
  type HttpApp,
  type HttpResponse,
  type Route,
} from '@ott/platform/http';

const noop = async (): Promise<HttpResponse> => ({ status: 204 });

/** Deliberately declared with the dynamic route first — order must not decide behaviour. */
const routes: readonly Route<unknown>[] = [
  { method: 'delete', path: '/contacts/:id', handler: noop },
  { method: 'get', path: '/contacts/archived', handler: noop },
  { method: 'get', path: '/me', handler: noop },
  { method: 'patch', path: '/me', handler: noop },
  { method: 'post', path: '/contacts', handler: noop },
];

describe('matchRoute', () => {
  it('matches a static path', () => {
    expect(matchRoute(routes, 'get', '/me')?.route.path).toBe('/me');
  });

  it('extracts a path parameter', () => {
    expect(matchRoute(routes, 'delete', '/contacts/abc-123')?.params).toEqual({ id: 'abc-123' });
  });

  it('decodes a url-encoded path parameter', () => {
    expect(matchRoute(routes, 'delete', '/contacts/abc%20123')?.params).toEqual({ id: 'abc 123' });
  });

  it('prefers a static segment over a dynamic one, whatever the declaration order', () => {
    const matched = matchRoute(routes, 'get', '/contacts/archived');
    expect(matched?.route.path).toBe('/contacts/archived');
    expect(matched?.params).toEqual({});
  });

  it('does not match the wrong method', () => {
    expect(matchRoute(routes, 'post', '/me')).toBeUndefined();
  });

  it('does not match an unknown path', () => {
    expect(matchRoute(routes, 'get', '/nope')).toBeUndefined();
  });

  it('does not match a path with extra segments', () => {
    expect(matchRoute(routes, 'post', '/contacts/extra')).toBeUndefined();
  });
});

describe('assertRoutesAreUnambiguous', () => {
  it('accepts a table whose routes can be told apart', () => {
    expect(() => assertRoutesAreUnambiguous(routes)).not.toThrow();
  });

  it('rejects the same method and path declared twice', () => {
    expect(() =>
      assertRoutesAreUnambiguous([
        { method: 'get', path: '/me', handler: noop },
        { method: 'get', path: '/me', handler: noop },
      ]),
    ).toThrow(/ambiguous route table/);
  });

  it('rejects two paths that differ only in the name of a dynamic segment', () => {
    expect(() =>
      assertRoutesAreUnambiguous([
        { method: 'get', path: '/contacts/:id', handler: noop },
        { method: 'get', path: '/contacts/:contactId', handler: noop },
      ]),
    ).toThrow(/ambiguous route table/);
  });

  it('accepts the same path under two methods', () => {
    expect(() =>
      assertRoutesAreUnambiguous([
        { method: 'get', path: '/me', handler: noop },
        { method: 'patch', path: '/me', handler: noop },
      ]),
    ).not.toThrow();
  });
});

describe('stripBasePath', () => {
  const app: HttpApp<unknown> = { basePath: '/api/v1', routes };

  it('strips the base path', () => {
    expect(stripBasePath(app, '/api/v1/me')).toBe('/me');
  });

  it('answers "/" for the base path itself', () => {
    expect(stripBasePath(app, '/api/v1')).toBe('/');
  });

  it('reports a path that does not belong to the app', () => {
    expect(stripBasePath(app, '/api/v2/me')).toBeUndefined();
    expect(stripBasePath(app, '/health')).toBeUndefined();
  });

  it('does not strip a prefix that only looks like the base path', () => {
    expect(stripBasePath(app, '/api/v1x/me')).toBeUndefined();
  });
});

describe('requireUuidParams', () => {
  const ok = async (): Promise<HttpResponse> => ({ status: 200 });
  const [guarded] = requireUuidParams<unknown>([{ method: 'get', path: '/conversations/:id', handler: ok }]);
  const call = (id: string) =>
    guarded!.handler(undefined, { headers: {}, params: { id }, query: {}, body: undefined });

  it('passes a UUID through to the handler', async () => {
    expect((await call('0192f1a4-7b3c-7d2e-8f00-123456789abc')).status).toBe(200);
  });

  it('answers 400 for a segment that cannot be an id, before the handler runs', async () => {
    const response = await call('not-a-uuid');
    expect(response.status).toBe(400);
  });

  it('keeps method and path, so the table is still checked for ambiguity', () => {
    expect(guarded).toMatchObject({ method: 'get', path: '/conversations/:id' });
  });
});
