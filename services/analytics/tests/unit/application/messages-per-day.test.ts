import { describe, expect, it } from 'vitest';
import { messagesPerDay } from '@analytics/application/messages-per-day.js';
import { FakeStatisticsReader } from '@analytics/tests/unit/fakes.js';
import { appError, ErrorCode } from '@ott/kernel';

const range = { from: '2026-09-25', to: '2026-09-27' };

describe('messagesPerDay', () => {
  it('fills a day the reader did not return, exactly once (T0 decision 1 — a gap is not a zero)', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.messagesPerDayRows = [{ day: '2026-09-25', count: 5 }];

    const result = await messagesPerDay({ statistics }, range);

    expect(result).toEqual({
      ok: true,
      value: [
        { day: '2026-09-25', count: 5 },
        { day: '2026-09-26', count: 0 },
        { day: '2026-09-27', count: 0 },
      ],
    });
  });

  it('propagates a reader failure rather than swallowing it', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.error = appError(ErrorCode.Internal, 'db unreachable');

    const result = await messagesPerDay({ statistics }, range);

    expect(result).toEqual({ ok: false, error: statistics.error });
  });
});
