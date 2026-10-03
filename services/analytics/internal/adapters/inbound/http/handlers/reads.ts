import type { AppError, Result } from '@ott/kernel';
import { byKind } from '@analytics/application/by-kind.js';
import { dailyActiveUsers } from '@analytics/application/daily-active-users.js';
import { messagesPerDay } from '@analytics/application/messages-per-day.js';
import { reactionCounts } from '@analytics/application/reaction-counts.js';
import { parseRangeQuery } from '@analytics/adapters/inbound/http/translate/range-query.js';
import type {
  ByKindDto,
  DauDto,
  MessagesPerDayDto,
  ReactionsDto,
} from '@analytics/contract/api/statistics.js';
import {
  authenticateAdmin,
  errorResponse,
  okResponse,
  type HttpRequest,
  type HttpResponse,
  type VerifiedCaller,
} from '@ott/platform/http';
import { notImplemented } from './not-implemented.js';
import type { AnalyticsDeps } from '@analytics/adapters/inbound/http/types.js';

/**
 * The four figures that need no new data (FR-6.1, 6.2, 6.3, 6.5) —
 * **ticket #58 owns this file**.
 *
 * `daily_user_activity` and `daily_reactions` (release #5 T3) already carry
 * everything these four routes answer from; ticket #58 is a date range, a
 * `StatisticsReader` implementation, and the DTOs `contract/api/statistics.ts`
 * already declared. Nothing here writes — if a use case in that ticket needs
 * a write, the ticket is wrong (`docs/plan/release-8-statistics.md` T1).
 */

/**
 * Every route starts the same way: verify the caller, or answer 401
 * (FR-1.9). No shared helper exists in analytics yet (unlike chat's
 * `handlers.ts`) — this and `respondFrom` below are local, the same
 * "nine lines costs less than a shared home for them" call
 * `not-implemented.ts` already made for this service.
 */
async function withCaller(
  deps: AnalyticsDeps,
  request: HttpRequest,
  run: (caller: VerifiedCaller) => Promise<HttpResponse>,
): Promise<HttpResponse> {
  const caller = await authenticateAdmin(request, deps.verifyAccessToken, deps.isAdmin);
  if (!caller.ok) return errorResponse(caller.error);
  return run(caller.value);
}

function respondFrom<T>(result: Result<T, AppError>, onOk: (value: T) => HttpResponse): HttpResponse {
  return result.ok ? onOk(result.value) : errorResponse(result.error);
}

export async function getMessagesPerDay(deps: AnalyticsDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async () => {
    const { statistics } = deps;
    if (statistics === undefined) return notImplemented('release #8', 'ticket #58 — messages per day');

    const range = parseRangeQuery(request.query, deps.clock.now());
    if (!range.ok) return errorResponse(range.error);

    const result = await messagesPerDay({ statistics }, range.value);
    return respondFrom(result, (points): HttpResponse => okResponse({ points } satisfies MessagesPerDayDto));
  });
}

export async function getDau(deps: AnalyticsDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async () => {
    const { statistics } = deps;
    if (statistics === undefined) return notImplemented('release #8', 'ticket #58 — daily active users');

    const range = parseRangeQuery(request.query, deps.clock.now());
    if (!range.ok) return errorResponse(range.error);

    const result = await dailyActiveUsers({ statistics }, range.value);
    return respondFrom(result, (points): HttpResponse => okResponse({ points } satisfies DauDto));
  });
}

export async function getByKind(deps: AnalyticsDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async () => {
    const { statistics } = deps;
    if (statistics === undefined)
      return notImplemented('release #8', 'ticket #58 — distribution by content type');

    const range = parseRangeQuery(request.query, deps.clock.now());
    if (!range.ok) return errorResponse(range.error);

    const result = await byKind({ statistics }, range.value);
    return respondFrom(result, (kinds): HttpResponse => okResponse({ kinds } satisfies ByKindDto));
  });
}

export async function getReactions(deps: AnalyticsDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async () => {
    const { statistics } = deps;
    if (statistics === undefined) return notImplemented('release #8', 'ticket #58 — reaction counts by type');

    const range = parseRangeQuery(request.query, deps.clock.now());
    if (!range.ok) return errorResponse(range.error);

    const result = await reactionCounts({ statistics }, range.value);
    return respondFrom(result, (reactions): HttpResponse => okResponse({ reactions } satisfies ReactionsDto));
  });
}
