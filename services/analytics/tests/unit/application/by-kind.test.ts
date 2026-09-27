import { describe, expect, it } from 'vitest';
import { byKind } from '@analytics/application/by-kind.js';
import { FakeStatisticsReader } from '@analytics/tests/unit/fakes.js';
import { appError, ErrorCode } from '@ott/kernel';

const range = { from: '2026-09-25', to: '2026-09-27' };

describe('byKind', () => {
  it('passes the reader\'s totals through unchanged — a distribution, not a day series, so no gap-fill', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.byKindRows = [
      { kind: 'text', count: 2 },
      { kind: 'image', count: 0 },
      { kind: 'video', count: 0 },
      { kind: 'document', count: 0 },
      { kind: 'reaction', count: 1 },
    ];

    const result = await byKind({ statistics }, range);

    expect(result).toEqual({ ok: true, value: statistics.byKindRows });
  });

  it('propagates a reader failure rather than swallowing it', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.error = appError(ErrorCode.Internal, 'db unreachable');

    const result = await byKind({ statistics }, range);

    expect(result).toEqual({ ok: false, error: statistics.error });
  });
});
