import { z } from 'zod';
import {
  authenticateAdmin,
  errorResponse,
  okResponse,
  parseWith,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import { parseRangeQuery } from '@analytics/adapters/inbound/http/translate/range-query.js';
import {
  decodeUserCursor,
  encodeUserCursor,
} from '@analytics/adapters/inbound/http/translate/user-cursor.js';
import { membershipChurn } from '@analytics/application/membership-churn.js';
import type { AdminUserActivityPageDto, MembershipChurnDto } from '@analytics/contract/api/statistics.js';
import type { UserActivityCursor } from '@analytics/application/ports.js';
import { notImplemented } from './not-implemented.js';
import type { AnalyticsDeps } from '@analytics/adapters/inbound/http/types.js';

const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).optional(),
});

/**
 * `GET /analytics/admin/by-user` (D-125, release #13 ticket S2). Admin only,
 * through `authenticateAdmin`; answers `AdminUserActivityPageDto`, busiest user
 * first. `limit` is 1–100 (default 50); `cursor` is the opaque `nextCursor` of
 * the previous page.
 */
export async function getAdminByUser(deps: AnalyticsDeps, request: HttpRequest): Promise<HttpResponse> {
  const caller = await authenticateAdmin(request, deps.verifyAccessToken, deps.isAdmin);
  if (!caller.ok) return errorResponse(caller.error);

  const { statistics } = deps;
  if (statistics === undefined) return notImplemented('release #13', 'ticket S2 — activity by user');

  const range = parseRangeQuery(request.query, deps.clock.now());
  if (!range.ok) return errorResponse(range.error);

  const page = parseWith(pageQuerySchema, request.query);
  if (!page.ok) return errorResponse(page.error);

  let cursor: UserActivityCursor | null = null;
  if (page.value.cursor !== undefined) {
    const decoded = decodeUserCursor(page.value.cursor);
    if (!decoded.ok) return errorResponse(decoded.error);
    cursor = decoded.value;
  }

  const result = await statistics.activityByUser(range.value, page.value.limit, cursor);
  if (!result.ok) return errorResponse(result.error);

  const dto: AdminUserActivityPageDto = {
    items: result.value.items,
    nextCursor: result.value.next === null ? null : encodeUserCursor(result.value.next),
  };
  return okResponse(dto);
}

/**
 * `GET /analytics/membership-churn` (D-150). Admin only: members who joined and
 * left groups per UTC day, system-wide, gap-filled. No per-user figure is in it.
 */
export async function getMembershipChurn(deps: AnalyticsDeps, request: HttpRequest): Promise<HttpResponse> {
  const caller = await authenticateAdmin(request, deps.verifyAccessToken, deps.isAdmin);
  if (!caller.ok) return errorResponse(caller.error);

  const { statistics } = deps;
  if (statistics === undefined) return notImplemented('release #14', 'D-150 — membership churn');

  const range = parseRangeQuery(request.query, deps.clock.now());
  if (!range.ok) return errorResponse(range.error);

  const result = await membershipChurn({ statistics }, range.value);
  if (!result.ok) return errorResponse(result.error);
  return okResponse({ points: result.value } satisfies MembershipChurnDto);
}
