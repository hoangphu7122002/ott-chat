import { describe, expect, it } from 'vitest';
import { appError, ErrorCode } from '@ott/kernel';
import { registrationsPerDay } from '@analytics/application/registrations-per-day.js';
import type { StatisticsRange } from '@analytics/domain/daily-series.js';
import { FakeStatisticsReader } from '@analytics/tests/unit/fakes.js';

const RANGE: StatisticsRange = { from: '2030-01-01', to: '2030-01-03' };

describe('registrationsPerDay (use case)', () => {
  it('fills every day the reader returned no row for (T0: a gap is not a zero)', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.registrationsPerDayRows = [{ day: '2030-01-02', count: 4 }];

    const result = await registrationsPerDay({ statistics }, RANGE);

    expect(result).toEqual({
      ok: true,
      value: {
        points: [
          { day: '2030-01-01', count: 0 },
          { day: '2030-01-02', count: 4 },
          { day: '2030-01-03', count: 0 },
        ],
      },
    });
  });

  it("propagates the reader's failure untouched", async () => {
    const failure = appError(ErrorCode.Internal, 'boom');
    const statistics = new FakeStatisticsReader();
    statistics.error = failure;

    const result = await registrationsPerDay({ statistics }, RANGE);

    expect(result).toEqual({ ok: false, error: failure });
  });
});
