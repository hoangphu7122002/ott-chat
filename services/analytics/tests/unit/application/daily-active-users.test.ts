import { describe, expect, it } from 'vitest';
import { dailyActiveUsers } from '@analytics/application/daily-active-users.js';
import { FakeStatisticsReader } from '@analytics/tests/unit/fakes.js';
import { appError, ErrorCode } from '@ott/kernel';

const range = { from: '2026-09-25', to: '2026-09-27' };

describe('dailyActiveUsers', () => {
  it('fills a day the reader did not return (FR-6.2, same gap rule as messagesPerDay)', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.dailyActiveUsersRows = [{ day: '2026-09-27', count: 2 }];

    const result = await dailyActiveUsers({ statistics }, range);

    expect(result).toEqual({
      ok: true,
      value: [
        { day: '2026-09-25', count: 0 },
        { day: '2026-09-26', count: 0 },
        { day: '2026-09-27', count: 2 },
      ],
    });
  });

  it('propagates a reader failure rather than swallowing it', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.error = appError(ErrorCode.Internal, 'db unreachable');

    const result = await dailyActiveUsers({ statistics }, range);

    expect(result).toEqual({ ok: false, error: statistics.error });
  });
});
