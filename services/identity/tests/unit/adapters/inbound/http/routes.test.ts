import { describe, expect, it } from 'vitest';
import { identityApp } from '@identity/adapters/inbound/http/routes.js';

describe('identityApp', () => {
  it('is mounted under the versioned api prefix', () => {
    expect(identityApp.basePath).toBe('/api/v1');
  });

  it('covers exactly the six documented routes', () => {
    const signature = identityApp.routes.map((route) => `${route.method} ${route.path}`).sort();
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
