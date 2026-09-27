import type { AppError, Result } from '@ott/kernel';
import type { StatisticsRange } from '@analytics/domain/daily-series.js';
import type { ReactionCount, StatisticsReader } from './ports.js';

/**
 * FR-6.5 — totals by reaction code over the whole range. A pure passthrough:
 * reaction codes are not a fixed enumerable set the way calendar days are,
 * so there is nothing to gap-fill — an absent code means zero, exactly like
 * an absent row.
 */
export const reactionCounts = async (
  ports: { statistics: StatisticsReader },
  range: StatisticsRange,
): Promise<Result<readonly ReactionCount[], AppError>> => ports.statistics.reactionCounts(range);
