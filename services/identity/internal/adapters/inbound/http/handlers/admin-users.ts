import type { HttpRequest, HttpResponse } from '@ott/platform/http';
import { ErrorCode } from '@ott/kernel';
import { statusForError } from '@ott/platform/http';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';

/**
 * `GET /admin/users`, `POST /admin/users/:userId/lock|unlock` — **ticket S3 owns this file** (D-126). Admin only, through
 * `authenticateAdmin`.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- seam stub
export function getAdminUsers(_deps: IdentityDeps, _request: HttpRequest): Promise<HttpResponse> {
  return notYet();
}
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- seam stub
export function postAdminLock(_deps: IdentityDeps, _request: HttpRequest): Promise<HttpResponse> {
  return notYet();
}
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- seam stub
export function postAdminUnlock(_deps: IdentityDeps, _request: HttpRequest): Promise<HttpResponse> {
  return notYet();
}

const notYet = (): Promise<HttpResponse> =>
  Promise.resolve({
    status: statusForError(ErrorCode.Internal),
    body: { error: { code: ErrorCode.Internal, message: 'not implemented yet — release #14, ticket S3' } },
  });
