import { appError, err, ErrorCode, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { getMyActivity } from '@analytics/adapters/inbound/http/handlers/me.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import type { AnalyticsDeps } from '@analytics/adapters/inbound/http/types.js';
import { emptyMyActivity, FakeStatisticsReader } from '@analytics/tests/unit/fakes.js';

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

/** `AnalyticsDeps.statistics` is optional — a literal omitting the key, not `{ statistics: undefined }` (`exactOptionalPropertyTypes`). */
function depsWithoutStatistics(): AnalyticsDeps {
  return { clock: fixedClock(NOW), verifyAccessToken: verifyAsAlice, isAdmin: async () => ok(true) };
}

describe('getMyActivity', () => {
  it('answers 401 with no token', async () => {
    const response = await getMyActivity(makeDeps(), requestWith({ headers: {} }));
    expect(response.status).toBe(401);
  });

  it('answers notImplemented (naming ticket S1) when no reader is wired', async () => {
    const response = await getMyActivity(depsWithoutStatistics(), requestWith());
    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ error: { message: expect.stringContaining('ticket S1') } });
  });

  it('answers 400 on a malformed date', async () => {
    const response = await getMyActivity(makeDeps(), requestWith({ query: { from: 'not-a-date' } }));
    expect(response.status).toBe(400);
  });

  it('answers 400 when from is after to', async () => {
    const response = await getMyActivity(
      makeDeps(),
      requestWith({ query: { from: '2026-09-27', to: '2026-09-01' } }),
    );
    expect(response.status).toBe(400);
  });

  it('answers with the MyActivityDto shape, from the fake', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.myActivityResult = {
      ...emptyMyActivity(),
      messagesPerDay: [{ day: '2026-09-25', count: 3 }],
      kinds: [
        { kind: 'text', count: 3 },
        { kind: 'image', count: 0 },
        { kind: 'video', count: 0 },
        { kind: 'document', count: 0 },
        { kind: 'reaction', count: 1 },
      ],
      totals: { messagesSent: 3, reactionsGiven: 1, activeDays: 1 },
      engagement: { repliesSent: 1, forwardsSent: 0, mentionsMade: 2, mediaBytesSent: 4096 },
      hourOfDayUtc: Array.from({ length: 24 }, (_, hour) => (hour === 10 ? 3 : 0)),
      messagesReceived: 5,
      receivedPerDay: [{ day: '2026-09-25', count: 5 }],
      topConversations: [{ conversationId: 'conv-1', kind: 'group', name: 'Team', messageCount: 3 }],
    };

    const response = await getMyActivity(makeDeps({ statistics }), requestWith());

    expect(response.status).toBe(200);
    expect(response.body).toEqual(statistics.myActivityResult);
  });

  it("ignores any userId in the query — the fake receives the caller's own id", async () => {
    const statistics = new FakeStatisticsReader();

    await getMyActivity(makeDeps({ statistics }), requestWith({ query: { userId: 'someone-else' } }));

    expect(statistics.lastMyActivityUserId).toBe('user-1');
  });
});
