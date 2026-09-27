import { describe, expect, it } from 'vitest';
import { reactionCounts } from '@analytics/application/reaction-counts.js';
import { FakeStatisticsReader } from '@analytics/tests/unit/fakes.js';
import { appError, ErrorCode } from '@ott/kernel';

const range = { from: '2026-09-25', to: '2026-09-27' };

describe('reactionCounts', () => {
  it('passes the reader\'s totals through unchanged — codes are not a fixed set, so no gap-fill', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.reactionCountsRows = [
      { code: 'heart', count: 3 },
      { code: 'laugh', count: 1 },
    ];

    const result = await reactionCounts({ statistics }, range);

    expect(result).toEqual({ ok: true, value: statistics.reactionCountsRows });
  });

  it('propagates a reader failure rather than swallowing it', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.error = appError(ErrorCode.Internal, 'db unreachable');

    const result = await reactionCounts({ statistics }, range);

    expect(result).toEqual({ ok: false, error: statistics.error });
  });
});
