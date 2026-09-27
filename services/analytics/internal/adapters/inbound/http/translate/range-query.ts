import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import { z } from 'zod';
import { parseWith, type HttpRequest } from '@ott/platform/http';
import { defaultRange, type StatisticsRange } from '@analytics/domain/daily-series.js';
import type { StatisticsRangeQuery } from '@analytics/contract/api/statistics.js';

/** Shape only: `YYYY-MM-DD` if present at all — the boundary rule every route here follows. */
const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD')
  .optional();
const rangeQuerySchema = z.object({ from: dateString, to: dateString });

const parseShape = (query: HttpRequest['query']): Result<StatisticsRangeQuery, AppError> =>
  parseWith(rangeQuerySchema, query);

/**
 * `from`/`to` are independently optional; each missing end falls back to the
 * matching end of `defaultRange` — FR-6.1's acceptance criterion, "a chart
 * over the last 30 days" (`daily-series.ts`). `from > to` is rejected here
 * rather than left to produce a query that mechanically returns nothing: it
 * is a caller mistake worth a 400, not a silently empty chart.
 *
 * One parser for every range route. `registrations-per-day` used to carry its
 * own, which required both ends, so the page's request that every other
 * figure answered was a 400 there alone (FR-6.6).
 */
export function parseRangeQuery(query: HttpRequest['query'], now: Date): Result<StatisticsRange, AppError> {
  const parsed = parseShape(query);
  if (!parsed.ok) return parsed;

  const fallback = defaultRange(now);
  const range: StatisticsRange = {
    from: parsed.value.from ?? fallback.from,
    to: parsed.value.to ?? fallback.to,
  };
  return range.from > range.to ? err(invalid('`from` must not be after `to`')) : ok(range);
}
