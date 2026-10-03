import type { HttpRequest, HttpResponse } from '@ott/platform/http';
import { ErrorCode } from '@ott/kernel';
import { statusForError } from '@ott/platform/http';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';

/**
 * `GET /admin/me` (D-125) — **ticket S1 owns this file**. Answers through
 * `authenticateAdmin` (`@ott/platform/http`); `AdminMeDto` on success.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- seam stub; S1 implements it
export function getAdminMe(_deps: IdentityDeps, _request: HttpRequest): Promise<HttpResponse> {
  return Promise.resolve({
    status: statusForError(ErrorCode.Internal),
    body: { error: { code: ErrorCode.Internal, message: 'not implemented yet — release #13, ticket S1' } },
  });
}
