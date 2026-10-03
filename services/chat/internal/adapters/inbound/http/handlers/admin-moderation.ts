import type { HttpRequest, HttpResponse } from '@ott/platform/http';
import { ErrorCode } from '@ott/kernel';
import { statusForError } from '@ott/platform/http';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';

/**
 * `GET /admin/moderation` — **ticket S4 owns this file** (D-126). Admin only, through
 * `authenticateAdmin`.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- seam stub
export function getAdminModeration(_deps: ChatDeps, _request: HttpRequest): Promise<HttpResponse> {
  return notYet();
}

const notYet = (): Promise<HttpResponse> =>
  Promise.resolve({
    status: statusForError(ErrorCode.Internal),
    body: { error: { code: ErrorCode.Internal, message: 'not implemented yet — release #14, ticket S4' } },
  });
