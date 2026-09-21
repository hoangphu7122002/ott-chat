import { describe, expect, it } from 'vitest';
import { identityRoutes, matchRoute } from '../../../../../internal/adapters/inbound/http/router.js';

describe('matchRoute', () => {
  it('matches each of the six documented routes', () => {
    expect(matchRoute('get', '/me')?.route.path).toBe('/me');
    expect(matchRoute('patch', '/me')?.route.path).toBe('/me');
    expect(matchRoute('get', '/users')?.route.path).toBe('/users');
    expect(matchRoute('get', '/contacts')?.route.path).toBe('/contacts');
    expect(matchRoute('post', '/contacts')?.route.path).toBe('/contacts');
    expect(matchRoute('delete', '/contacts/abc-123')?.route.path).toBe('/contacts/:id');
  });

  it('extracts a path parameter', () => {
    const matched = matchRoute('delete', '/contacts/abc-123');
    expect(matched?.params).toEqual({ id: 'abc-123' });
  });

  it('decodes a url-encoded path parameter', () => {
    const matched = matchRoute('delete', '/contacts/abc%20123');
    expect(matched?.params).toEqual({ id: 'abc 123' });
  });

  it('does not match the wrong method', () => {
    expect(matchRoute('post', '/me')).toBeUndefined();
    expect(matchRoute('delete', '/users')).toBeUndefined();
  });

  it('does not match an unknown path', () => {
    expect(matchRoute('get', '/nope')).toBeUndefined();
  });

  it('does not match a path with extra segments', () => {
    expect(matchRoute('get', '/contacts/extra')).toBeUndefined();
  });

  it('covers exactly the six routes from the ticket', () => {
    const signature = identityRoutes.map((r) => `${r.method} ${r.path}`).sort();
    expect(signature).toEqual(
      [
        'delete /contacts/:id',
        'get /contacts',
        'get /me',
        'get /users',
        'patch /me',
        'post /contacts',
      ].sort(),
    );
  });
});
