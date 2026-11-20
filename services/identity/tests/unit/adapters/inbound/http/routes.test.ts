import { describe, expect, it } from 'vitest';
import { identityApp } from '@identity/adapters/inbound/http/routes.js';

describe('identityApp', () => {
  it('is mounted under the versioned api prefix', () => {
    expect(identityApp.basePath).toBe('/api/v1');
  });

  it('covers exactly the documented routes', () => {
    const signature = identityApp.routes.map((route) => `${route.method} ${route.path}`).sort();
    expect(signature).toEqual(
      [
        'delete /contacts/:id',
        'get /contacts',
        'get /me',
        'get /users',
        'patch /me',
        'post /contacts',
        'get /users/:id',
        'post /friend-requests',
        'get /friend-requests',
        'post /friend-requests/:id/accept',
        'post /friend-requests/:id/decline',
        'post /friend-requests/:id/cancel',
        'delete /friends/:userId',
        'get /blocks',
        'put /blocks/:userId',
        'delete /blocks/:userId',
        'get /people/suggestions', // D-160
        'post /me/avatar/upload-url',
        'post /me/cover/upload-url', // D-167
        'post /me/deletion',
        'get /admin/me', // D-125, release #13 ticket S1
        'get /admin/users', // D-126, release #14 ticket S3
        'post /admin/users/:userId/lock',
        'post /admin/users/:userId/deletion',
        'post /admin/users/:userId/unlock',
        'get /admin/admins', // D-154
        'post /admin/admins',
        'delete /admin/admins/:userId',
        'put /admin/admins/:userId/roles', // D-161
        'get /admin/role-audit',
        'get /me/qr', // D-175
        'post /me/qr/rotate',
        'get /users/by-qr/:token',
      ].sort(),
    );
  });
});
