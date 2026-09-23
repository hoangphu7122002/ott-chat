import { describe, expect, it } from 'vitest';
import { chatApp } from '@chat/adapters/inbound/http/routes.js';

describe('chatApp', () => {
  it('is mounted under the versioned api prefix', () => {
    expect(chatApp.basePath).toBe('/api/v1');
  });

  it('covers exactly the eight documented routes', () => {
    const signature = chatApp.routes.map((route) => `${route.method} ${route.path}`).sort();
    expect(signature).toEqual(
      [
        'post /conversations',
        'get /conversations',
        'get /conversations/:id/messages',
        'post /conversations/:id/messages',
        'patch /conversations/:id',
        'post /conversations/:id/members',
        'delete /conversations/:id/members/:userId',
        'post /conversations/:id/owner',
      ].sort(),
    );
  });

  it('lets members/:userId and owner coexist — static beats dynamic, proven at load', () => {
    // `assertRoutesAreUnambiguous` already ran at import time; if the two shapes
    // clashed, importing this module would have thrown before this test ran.
    expect(chatApp.routes.some((r) => r.path === '/conversations/:id/members/:userId')).toBe(true);
    expect(chatApp.routes.some((r) => r.path === '/conversations/:id/owner')).toBe(true);
  });
});
