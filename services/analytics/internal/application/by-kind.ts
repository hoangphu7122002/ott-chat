import type { AppError, Result } from '@ott/kernel';
import type { StatisticsRange } from '@analytics/domain/daily-series.js';
import type { ContentKindCount, StatisticsReader } from './ports.js';

/**
 * FR-6.3 — totals over the whole range, one distribution, not a day series.
 * A pure passthrough on purpose: no gap to fill (there is no "missing kind",
 * only a kind at zero, which `statistics-repository.ts` already returns via
 * `coalesce`), so this seam exists only so the handler never depends on the
 * port directly.
 */
export const byKind = async (
  ports: { statistics: StatisticsReader },
  range: StatisticsRange,
): Promise<Result<readonly ContentKindCount[], AppError>> => ports.statistics.byKind(range);
