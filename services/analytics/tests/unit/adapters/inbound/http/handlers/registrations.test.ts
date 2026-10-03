import { describe, expect, it } from 'vitest';
import { ok } from '@ott/kernel';
import type { HttpRequest } from '@ott/platform/http';
import { getRegistrationsPerDay } from '@analytics/adapters/inbound/http/handlers/registrations.js';
import type { AnalyticsDeps } from '@analytics/adapters/inbound/http/types.js';
import { FakeStatisticsReader } from '@analytics/tests/unit/fakes.js';

const CALLER = { userId: 'u1', email: 'u1@example.test' };

const request = (
  query: Readonly<Record<string, string | undefined>> = {},
  authorised = true,
): HttpRequest => ({
  headers: authorised ? { authorization: 'Bearer token' } : {},
  params: {},
  query,
  body: undefined,
});

const baseDeps = (statistics?: AnalyticsDeps['statistics']): AnalyticsDeps => ({
  clock: { now: () => new Date('2030-01-04T00:00:00.000Z') },
  verifyAccessToken: async () => ok(CALLER),
  isAdmin: async () => ok(true),
  ...(statistics === undefined ? {} : { statistics }),
});

describe('GET /registrations-per-day', () => {
  it('answers not-implemented when this deployment has no statistics adapter wired', async () => {
    const response = await getRegistrationsPerDay(
      baseDeps(),
      request({ from: '2030-01-01', to: '2030-01-02' }),
    );

    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ error: { message: expect.stringContaining('ticket #60') } });
  });

  it('answers 401 when the caller has no bearer token', async () => {
    const statistics = new FakeStatisticsReader();

    const response = await getRegistrationsPerDay(
      baseDeps(statistics),
      request({ from: '2030-01-01', to: '2030-01-02' }, false),
    );

    expect(response.status).toBe(401);
  });

  it('answers 400 for a malformed range', async () => {
    const statistics = new FakeStatisticsReader();

    const response = await getRegistrationsPerDay(
      baseDeps(statistics),
      request({ from: '2030-01-05', to: '2030-01-01' }),
    );

    expect(response.status).toBe(400);
  });

  it('defaults a missing range to the last 30 days, as every other figure does (FR-6.6)', async () => {
    const statistics = new FakeStatisticsReader();

    const response = await getRegistrationsPerDay(baseDeps(statistics), request({}));

    expect(response.status).toBe(200);
    expect((response.body as { points: unknown[] }).points).toHaveLength(30);
  });

  it('ignores an unknown parameter rather than refusing the request', async () => {
    const statistics = new FakeStatisticsReader();

    const response = await getRegistrationsPerDay(baseDeps(statistics), request({ days: '30' }));

    expect(response.status).toBe(200);
  });

  it('returns the gap-filled series for a valid, authorised request', async () => {
    const statistics = new FakeStatisticsReader();
    statistics.registrationsPerDayRows = [{ day: '2030-01-02', count: 5 }];

    const response = await getRegistrationsPerDay(
      baseDeps(statistics),
      request({ from: '2030-01-01', to: '2030-01-03' }),
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      points: [
        { day: '2030-01-01', count: 0 },
        { day: '2030-01-02', count: 5 },
        { day: '2030-01-03', count: 0 },
      ],
    });
    // The query parameters reach the reader unchanged. Without this the test
    // would still pass if the handler ignored the range and the gap-filler
    // happened to produce the right three days anyway.
    expect(statistics.lastRange('registrationsPerDay')).toEqual({
      from: '2030-01-01',
      to: '2030-01-03',
    });
  });
});
