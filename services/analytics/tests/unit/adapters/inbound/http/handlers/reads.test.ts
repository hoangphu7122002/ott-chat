import { appError, err, ErrorCode, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import {
  getByKind,
  getDau,
  getMessagesPerDay,
  getReactions,
} from '@analytics/adapters/inbound/http/handlers/reads.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import type { AnalyticsDeps } from '@analytics/adapters/inbound/http/types.js';
import { FakeStatisticsReader } from '@analytics/tests/unit/fakes.js';

const NOW = new Date('2026-09-27T12:00:00.000Z');

const verifyAsAlice: VerifyAccessToken = async (token) =>
  token === 'alice-token'
    ? ok({ userId: 'user-1', email: 'alice@example.com' })
    : err(appError(ErrorCode.Unauthorised, 'unknown token'));

function makeDeps(overrides: Partial<AnalyticsDeps> = {}): AnalyticsDeps {
  return {
    statistics: new FakeStatisticsReader(),
    clock: fixedClock(NOW),
    verifyAccessToken: verifyAsAlice,
    isAdmin: async () => ok(true),
    ...overrides,
  };
}

function requestWith(overrides: Partial<HttpRequest> = {}): HttpRequest {
  return {
    headers: { authorization: 'Bearer alice-token' },
    params: {},
    query: {},
    body: undefined,
    ...overrides,
  };
}

/** `AnalyticsDeps.statistics` is optional — a literal omitting the key, not `{ statistics: undefined }` (the latter fails `exactOptionalPropertyTypes`). */
function depsWithoutStatistics(): AnalyticsDeps {
  return { clock: fixedClock(NOW), verifyAccessToken: verifyAsAlice, isAdmin: async () => ok(true) };
}

describe('getMessagesPerDay', () => {
  it('answers 401 with no token', async () => {
    const response = await getMessagesPerDay(makeDeps(), requestWith({ headers: {} }));
    expect(response.status).toBe(401);
  });

  it('answers notImplemented (naming ticket #58) when no reader is wired', async () => {
    const response = await getMessagesPerDay(depsWithoutStatistics(), requestWith());
    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ error: { message: expect.stringContaining('ticket #58') } });
  });

  it('defaults to the last 30 days ending on the clock\'s "today" when no from/to given', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.messagesPerDayRows = [{ day: '2026-09-27', count: 4 }];

    const response = await getMessagesPerDay(makeDeps({ statistics }), requestWith());

    expect(response.status).toBe(200);
    const body = response.body as { points: { day: string; count: number }[] };
    expect(body.points).toHaveLength(30);
    expect(body.points[0]).toEqual({ day: '2026-08-29', count: 0 });
    expect(body.points.at(-1)).toEqual({ day: '2026-09-27', count: 4 });
  });

  it('uses the explicit from/to query params when given, and fills a gap day as 0', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.messagesPerDayRows = [{ day: '2026-09-25', count: 9 }];

    const response = await getMessagesPerDay(
      makeDeps({ statistics }),
      requestWith({ query: { from: '2026-09-25', to: '2026-09-26' } }),
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      points: [
        { day: '2026-09-25', count: 9 },
        { day: '2026-09-26', count: 0 },
      ],
    });
  });

  it('answers 400 on a malformed date', async () => {
    const response = await getMessagesPerDay(makeDeps(), requestWith({ query: { from: 'not-a-date' } }));
    expect(response.status).toBe(400);
  });

  it('answers 400 when from is after to', async () => {
    const response = await getMessagesPerDay(
      makeDeps(),
      requestWith({ query: { from: '2026-09-27', to: '2026-09-01' } }),
    );
    expect(response.status).toBe(400);
  });
});

describe('getDau', () => {
  it('answers with the daily active user count DTO shape', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.dailyActiveUsersRows = [{ day: '2026-09-25', count: 2 }];

    const response = await getDau(
      makeDeps({ statistics }),
      requestWith({ query: { from: '2026-09-25', to: '2026-09-25' } }),
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ points: [{ day: '2026-09-25', count: 2 }] });
  });

  it('answers notImplemented when no reader is wired', async () => {
    const response = await getDau(depsWithoutStatistics(), requestWith());
    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ error: { message: expect.stringContaining('ticket #58') } });
  });
});

describe('getByKind', () => {
  it('answers with the kinds DTO shape, unfilled (a distribution, not a day series)', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.byKindRows = [
      { kind: 'text', count: 1 },
      { kind: 'image', count: 0 },
      { kind: 'video', count: 0 },
      { kind: 'document', count: 0 },
      { kind: 'reaction', count: 0 },
    ];

    const response = await getByKind(makeDeps({ statistics }), requestWith());

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ kinds: statistics.byKindRows });
  });
});

describe('getReactions', () => {
  it('answers with the reactions DTO shape', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.reactionCountsRows = [{ code: 'heart', count: 3 }];

    const response = await getReactions(makeDeps({ statistics }), requestWith());

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ reactions: [{ code: 'heart', count: 3 }] });
  });
});
