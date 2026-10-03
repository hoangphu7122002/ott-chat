import type { HttpRequest, HttpResponse } from '@ott/platform/http';
import { notImplemented } from './not-implemented.js';
import type { AnalyticsDeps } from '@analytics/adapters/inbound/http/types.js';

/**
 * `GET /analytics/admin/by-user` (D-125) — **ticket S2 owns this file**.
 * Admin only, through `authenticateAdmin`; answers `AdminUserActivityPageDto`.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- seam stub; S2 implements it
export function getAdminByUser(_deps: AnalyticsDeps, _request: HttpRequest): Promise<HttpResponse> {
  return Promise.resolve(notImplemented('release #13', 'ticket S2 — activity by user'));
}
