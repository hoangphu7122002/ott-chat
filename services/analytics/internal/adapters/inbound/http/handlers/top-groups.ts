import { z } from 'zod';
import {
  authenticateAdmin,
  errorResponse,
  okResponse,
  parseWith,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import { dayOf } from '@analytics/domain/day.js';
import type { StatisticsRange } from '@analytics/domain/daily-series.js';
import type { TopGroupsDto } from '@analytics/contract/api/statistics.js';
import type { AnalyticsDeps } from '@analytics/adapters/inbound/http/types.js';
import { notImplemented } from './not-implemented.js';

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const DEFAULT_WINDOW_DAYS = 30;
const MS_PER_DAY = 86_400_000;

const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');

const topGroupsQuerySchema = z.object({
  from: dayString.optional(),
  to: dayString.optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
});

/**
 * `from`/`to` default to the last `DEFAULT_WINDOW_DAYS` UTC days ending
 * today (`clock.now()`, never the machine's local day) — the same "last 30
 * days" default FR-6.1's acceptance criterion names for the day-series
 * routes. Each end defaults independently, so `?to=2026-01-31` alone still
 * gets a sensible 30-day window rather than an error.
 */
function resolveRange(now: Date, from: string | undefined, to: string | undefined): StatisticsRange {
  const resolvedTo = to ?? dayOf(now.toISOString());
  const resolvedFrom =
    from ??
    dayOf(
      new Date(
        new Date(`${resolvedTo}T00:00:00.000Z`).getTime() - (DEFAULT_WINDOW_DAYS - 1) * MS_PER_DAY,
      ).toISOString(),
    );
  return { from: resolvedFrom, to: resolvedTo };
}

/**
 * The conversation dimension (FR-6.4) — **ticket #59 owns this file**.
 *
 * `MessageSentEvent` already carries `conversationId`; what is missing is a
 * place to put it. Ticket #59 adds `analytics.daily_conversation_activity`
 * (migration + Drizzle table + the writer's `INSERT … ON CONFLICT`, all in
 * the same claim-and-increment as the existing tables so FR-6.7 still holds
 * for this one too), then this route
 * (`docs/plan/release-8-statistics.md` T2). It cannot be backfilled: events
 * already consumed are gone from the queue, so the chart starts at deploy
 * time.
 *
 * `deps.statistics` is checked **before** authenticating, not after — unlike
 * `chat`'s `getPresence` — because `routes.test.ts` (T0, #57) already fixed
 * the contract every route in this file answers to: "every route here
 * answers before touching a caller" for as long as it is unimplemented in
 * this environment. `deps.statistics === undefined` is exactly that state,
 * the same way `deps.connections` being absent was for `getPresence` before
 * release #7 wired DynamoDB — the route is real, the environment just has
 * not been given a reader.
 */
export async function getTopGroups(deps: AnalyticsDeps, request: HttpRequest): Promise<HttpResponse> {
  if (deps.statistics === undefined) {
    return notImplemented('release #8', 'ticket #59 — most active groups');
  }

  const caller = await authenticateAdmin(request, deps.verifyAccessToken, deps.isAdmin);
  if (!caller.ok) return errorResponse(caller.error);

  const parsed = parseWith(topGroupsQuerySchema, request.query);
  if (!parsed.ok) return errorResponse(parsed.error);

  const range = resolveRange(deps.clock.now(), parsed.value.from, parsed.value.to);
  const result = await deps.statistics.topGroups(range, parsed.value.limit);
  if (!result.ok) return errorResponse(result.error);

  const dto: TopGroupsDto = {
    groups: result.value.map((group) => ({
      conversationId: group.conversationId,
      name: group.name,
      messageCount: group.messageCount,
    })),
  };
  return okResponse(dto);
}
