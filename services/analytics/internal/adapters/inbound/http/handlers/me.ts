import type { HttpRequest, HttpResponse } from '@ott/platform/http';
import { notImplemented } from './not-implemented.js';
import type { AnalyticsDeps } from '@analytics/adapters/inbound/http/types.js';

/**
 * `GET /analytics/me` — the caller's own activity (D-124) — **ticket S1 owns
 * this file**. The answer is `MyActivityDto`; the user id is the verified
 * caller's, never a request parameter.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- seam stub; S1 implements it
export function getMyActivity(_deps: AnalyticsDeps, _request: HttpRequest): Promise<HttpResponse> {
  return Promise.resolve(notImplemented('release #12', 'ticket S1 — my activity'));
}
