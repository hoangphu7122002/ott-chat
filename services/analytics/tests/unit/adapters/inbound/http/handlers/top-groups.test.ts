import { describe, expect, it } from 'vitest';
import { appError, err, ErrorCode, fixedClock, ok } from '@ott/kernel';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import { getTopGroups } from '@analytics/adapters/inbound/http/handlers/top-groups.js';
import type { AnalyticsDeps } from '@analytics/adapters/inbound/http/types.js';
import { FakeStatisticsReader } from '@analytics/tests/unit/fakes.js';

const clock = fixedClock(new Date('2026-09-27T12:00:00.000Z'));

const verifyAccessToken: VerifyAccessToken = async (token) => {
  if (token === 'alice-token') return ok({ userId: 'user-1', email: 'alice@example.com' });
  return err(appError(ErrorCode.Unauthorised, 'unknown token'));
};

function makeDeps(overrides: Partial<AnalyticsDeps> = {}): AnalyticsDeps {
  return { clock, verifyAccessToken, isAdmin: async () => ok(true), ...overrides };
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

describe('getTopGroups', () => {
  it('answers 500, naming the ticket, when no statistics reader is wired — same as every other route today', async () => {
    const response = await getTopGroups(makeDeps(), requestWith({ headers: {} }));

    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ error: { message: expect.stringContaining('ticket #59') } });
  });

  it('answers 401 for a caller with no valid token, once a reader is wired', async () => {
    const statistics = new FakeStatisticsReader();

    const response = await getTopGroups(makeDeps({ statistics }), requestWith({ headers: {} }));

    expect(response.status).toBe(401);
  });

  it('ranks the groups the reader returns', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.groups = [
      { conversationId: 'conv-1', name: 'Loud Group', messageCount: 42 },
      { conversationId: 'conv-2', name: 'Quiet Group', messageCount: 3 },
    ];

    const response = await getTopGroups(makeDeps({ statistics }), requestWith());

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      groups: [
        { conversationId: 'conv-1', name: 'Loud Group', messageCount: 42 },
        { conversationId: 'conv-2', name: 'Quiet Group', messageCount: 3 },
      ],
    });
  });

  it('defaults to the last 30 UTC days ending today, and a limit of 10', async () => {
    const statistics = new FakeStatisticsReader();

    await getTopGroups(makeDeps({ statistics }), requestWith());

    expect(statistics.lastTopGroupsCall).toEqual({
      range: { from: '2026-08-29', to: '2026-09-27' },
      limit: 10,
    });
  });

  it('honours from/to/limit query params', async () => {
    const statistics = new FakeStatisticsReader();

    await getTopGroups(
      makeDeps({ statistics }),
      requestWith({ query: { from: '2026-01-01', to: '2026-01-31', limit: '5' } }),
    );

    expect(statistics.lastTopGroupsCall).toEqual({
      range: { from: '2026-01-01', to: '2026-01-31' },
      limit: 5,
    });
  });

  it('answers 400 for a malformed query param', async () => {
    const statistics = new FakeStatisticsReader();

    const response = await getTopGroups(
      makeDeps({ statistics }),
      requestWith({ query: { limit: 'not-a-number' } }),
    );

    expect(response.status).toBe(400);
  });

  it('answers the reader error when it fails', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.topGroups = async () => err(appError(ErrorCode.Internal, 'db is down'));

    const response = await getTopGroups(makeDeps({ statistics }), requestWith());

    expect(response.status).toBe(500);
  });
});
