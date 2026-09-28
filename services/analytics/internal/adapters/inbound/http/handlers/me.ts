import type { AppError, Result } from '@ott/kernel';
import { myActivity } from '@analytics/application/my-activity.js';
import { parseRangeQuery } from '@analytics/adapters/inbound/http/translate/range-query.js';
import type { MyActivityDto } from '@analytics/contract/api/statistics.js';
import {
  authenticate,
  errorResponse,
  okResponse,
  type HttpRequest,
  type HttpResponse,
  type VerifiedCaller,
} from '@ott/platform/http';
import { notImplemented } from './not-implemented.js';
import type { AnalyticsDeps } from '@analytics/adapters/inbound/http/types.js';

/**
 * `GET /analytics/me` — the caller's own activity (D-124, release #12
 * ticket S1). The answer is `MyActivityDto`; the user id is the verified
 * caller's (`caller.userId`), never a request parameter — `?userId=` in the
 * query, if a caller sends one, is never read here, so there is no way to
 * ask for another user's figures.
 *
 * `withCaller` and `respondFrom` are copied from `reads.ts` rather than
 * shared — nine lines, same call this service already made for
 * `not-implemented.ts` and `reads.ts` itself.
 */
async function withCaller(
  deps: AnalyticsDeps,
  request: HttpRequest,
  run: (caller: VerifiedCaller) => Promise<HttpResponse>,
): Promise<HttpResponse> {
  const caller = await authenticate(request, deps.verifyAccessToken);
  if (!caller.ok) return errorResponse(caller.error);
  return run(caller.value);
}

function respondFrom<T>(result: Result<T, AppError>, onOk: (value: T) => HttpResponse): HttpResponse {
  return result.ok ? onOk(result.value) : errorResponse(result.error);
}

export async function getMyActivity(deps: AnalyticsDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const { statistics } = deps;
    if (statistics === undefined) return notImplemented('release #12', 'ticket S1 — my activity');

    const range = parseRangeQuery(request.query, deps.clock.now());
    if (!range.ok) return errorResponse(range.error);

    const result = await myActivity({ statistics }, caller.userId, range.value);
    return respondFrom(result, (activity): HttpResponse => okResponse(activity satisfies MyActivityDto));
  });
}
