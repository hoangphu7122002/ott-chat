import type { AppError, Result } from '@ott/kernel';
import type { StatisticsRange } from '@analytics/domain/daily-series.js';
import type { MyActivity, StatisticsReader } from './ports.js';

/**
 * D-124 (release #12, ticket S1) — the caller's own activity. A pure
 * passthrough, same reasoning as `by-kind.ts`: **not** gap-filled, unlike
 * `messages-per-day.ts`. `contract/api/statistics.ts#MyActivityDto` says so
 * explicitly — `messagesPerDay` here is absent for a day with no messages,
 * and the client fills the gap, the same as it would for any other missing
 * day. This exists only so the handler depends on this seam, not the port
 * directly, matching every other use case in this folder.
 */
export const myActivity = async (
  ports: { statistics: StatisticsReader },
  userId: string,
  range: StatisticsRange,
): Promise<Result<MyActivity, AppError>> => ports.statistics.myActivity(userId, range);
