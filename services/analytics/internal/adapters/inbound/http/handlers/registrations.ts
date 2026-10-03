import {
  authenticateAdmin,
  errorResponse,
  okResponse,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import { registrationsPerDay } from '@analytics/application/registrations-per-day.js';
import { parseRangeQuery } from '@analytics/adapters/inbound/http/translate/range-query.js';
import type { AnalyticsDeps } from '@analytics/adapters/inbound/http/types.js';
import { notImplemented } from './not-implemented.js';

/**
 * New registrations per day (FR-6.6) — **ticket #60 owns this file**.
 *
 * Reads `identity.profiles.created_at` — a cross-schema read (D-06), the same
 * pattern `notification`'s `external-tables.ts` already uses for
 * `public.processed_events`: only the columns this query touches are
 * declared, and a test checks they still exist. No event, no new publisher
 * (`docs/plan/release-8-statistics.md` T3).
 */

/**
 * `deps.statistics` is absent wherever this ticket has not landed in *this*
 * deployment yet (`adapters/inbound/http/types.ts`'s own doc on the field) —
 * `routes.test.ts` exercises exactly that case for all six routes. Present,
 * this authenticates the caller (every route requires one — NFR-6, no
 * admin/role gate yet, `contract/api/statistics.ts` decision 3's rationale
 * applies here too), parses the range, and calls the use case.
 */
export async function getRegistrationsPerDay(
  deps: AnalyticsDeps,
  request: HttpRequest,
): Promise<HttpResponse> {
  if (deps.statistics === undefined) {
    return notImplemented('release #8', 'ticket #60 — new registrations per day');
  }

  const caller = await authenticateAdmin(request, deps.verifyAccessToken, deps.isAdmin);
  if (!caller.ok) return errorResponse(caller.error);

  const range = parseRangeQuery(request.query, deps.clock.now());
  if (!range.ok) return errorResponse(range.error);

  const result = await registrationsPerDay({ statistics: deps.statistics }, range.value);
  return result.ok ? okResponse(result.value) : errorResponse(result.error);
}
