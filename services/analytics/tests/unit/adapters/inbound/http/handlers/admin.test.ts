import { appError, err, ErrorCode, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { getAdminByUser, getMembershipChurn } from '@analytics/adapters/inbound/http/handlers/admin.js';
import {
  getDau,
  getByKind,
  getMessagesPerDay,
  getReactions,
} from '@analytics/adapters/inbound/http/handlers/reads.js';
import { getRegistrationsPerDay } from '@analytics/adapters/inbound/http/handlers/registrations.js';
import { getTopGroups } from '@analytics/adapters/inbound/http/handlers/top-groups.js';
import { getMyActivity } from '@analytics/adapters/inbound/http/handlers/me.js';
import {
  decodeUserCursor,
  encodeUserCursor,
} from '@analytics/adapters/inbound/http/translate/user-cursor.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import type { AnalyticsDeps } from '@analytics/adapters/inbound/http/types.js';
import { FakeStatisticsReader } from '@analytics/tests/unit/fakes.js';

const NOW = new Date('2026-09-27T12:00:00.000Z');
const USER_ID = '0190a000-0000-7000-8000-000000000001';

const verify: VerifyAccessToken = async (token) =>
  token === 'admin-token'
    ? ok({ userId: 'admin-1', email: 'admin@example.com' })
    : token === 'user-token'
      ? ok({ userId: 'user-1', email: 'user@example.com' })
      : err(appError(ErrorCode.Unauthorised, 'unknown token'));

function makeDeps(overrides: Partial<AnalyticsDeps> = {}): AnalyticsDeps {
  return {
    statistics: new FakeStatisticsReader(),
    clock: fixedClock(NOW),
    verifyAccessToken: verify,
    isAdmin: async (userId) => ok(userId === 'admin-1'),
    ...overrides,
  };
}

const requestAs = (token: string | undefined, query: HttpRequest['query'] = {}): HttpRequest => ({
  headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  params: {},
  query,
  body: undefined,
});

const gated = {
  '/messages-per-day': getMessagesPerDay,
  '/dau': getDau,
  '/by-kind': getByKind,
  '/reactions': getReactions,
  '/top-groups': getTopGroups,
  '/registrations-per-day': getRegistrationsPerDay,
  '/admin/by-user': getAdminByUser,
  '/membership-churn': getMembershipChurn,
};

describe.each(Object.entries(gated))('%s is admin only', (_path, handler) => {
  it('answers 401 with no token', async () => {
    expect((await handler(makeDeps(), requestAs(undefined))).status).toBe(401);
  });

  it('answers 403 to a signed-in non-admin', async () => {
    expect((await handler(makeDeps(), requestAs('user-token'))).status).toBe(403);
  });

  it('answers 200 to an admin', async () => {
    expect((await handler(makeDeps(), requestAs('admin-token'))).status).toBe(200);
  });
});

describe('/me stays open', () => {
  it('answers 200 to a signed-in non-admin', async () => {
    expect((await getMyActivity(makeDeps(), requestAs('user-token'))).status).toBe(200);
  });
});

describe('getAdminByUser', () => {
  it('answers 500 when isAdmin fails', async () => {
    const deps = makeDeps({ isAdmin: async () => err(appError(ErrorCode.Internal, 'db down')) });
    expect((await getAdminByUser(deps, requestAs('admin-token'))).status).toBe(500);
  });

  it.each(['0', '101', '-1', 'abc', '1.5'])('answers 400 on limit=%s', async (limit) => {
    const response = await getAdminByUser(makeDeps(), requestAs('admin-token', { limit }));
    expect(response.status).toBe(400);
  });

  it('answers 400 on a malformed cursor', async () => {
    const response = await getAdminByUser(makeDeps(), requestAs('admin-token', { cursor: '%%%' }));
    expect(response.status).toBe(400);
  });

  it('answers 400 when from is after to', async () => {
    const response = await getAdminByUser(
      makeDeps(),
      requestAs('admin-token', { from: '2026-09-27', to: '2026-09-01' }),
    );
    expect(response.status).toBe(400);
  });

  it('defaults to limit 50 and the default range, with no cursor', async () => {
    const statistics = new FakeStatisticsReader();
    await getAdminByUser(makeDeps({ statistics }), requestAs('admin-token'));
    expect(statistics.lastActivityByUser).toEqual({ limit: 50, cursor: null });
  });

  it('passes limit, range and the decoded cursor to the reader, and encodes nextCursor', async () => {
    const statistics = new FakeStatisticsReader();
    const item = {
      userId: USER_ID,
      displayName: 'Alice',
      email: 'alice@example.com',
      messagesSent: 7,
      reactionsGiven: 2,
      activeDays: 3,
    };
    statistics.userActivityPage = { items: [item], next: { messagesSent: 7, userId: USER_ID } };
    const cursor = encodeUserCursor({ messagesSent: 9, userId: USER_ID });

    const response = await getAdminByUser(
      makeDeps({ statistics }),
      requestAs('admin-token', { from: '2026-09-01', to: '2026-09-10', limit: '100', cursor }),
    );

    expect(response.status).toBe(200);
    expect(statistics.lastActivityByUser).toEqual({
      limit: 100,
      cursor: { messagesSent: 9, userId: USER_ID },
    });
    expect(statistics.lastRange('activityByUser')).toEqual({ from: '2026-09-01', to: '2026-09-10' });
    const body = response.body as { items: unknown[]; nextCursor: string };
    expect(body.items).toEqual([item]);
    expect(decodeUserCursor(body.nextCursor)).toEqual(ok({ messagesSent: 7, userId: USER_ID }));
  });

  it('answers nextCursor null on the last page', async () => {
    const response = await getAdminByUser(makeDeps(), requestAs('admin-token'));
    expect(response.body).toEqual({ items: [], nextCursor: null });
  });
});

describe('getMembershipChurn (D-150)', () => {
  it('fills every day of the range, zero where nothing changed', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.membershipChurnRows = [{ day: '2026-09-26', joined: 4, left: 1 }];

    const response = await getMembershipChurn(
      makeDeps({ statistics }),
      requestAs('admin-token', { from: '2026-09-25', to: '2026-09-27' }),
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      points: [
        { day: '2026-09-25', joined: 0, left: 0 },
        { day: '2026-09-26', joined: 4, left: 1 },
        { day: '2026-09-27', joined: 0, left: 0 },
      ],
    });
  });

  it('answers 400 when from is after to', async () => {
    const response = await getMembershipChurn(
      makeDeps(),
      requestAs('admin-token', { from: '2026-09-27', to: '2026-09-01' }),
    );
    expect(response.status).toBe(400);
  });
});
