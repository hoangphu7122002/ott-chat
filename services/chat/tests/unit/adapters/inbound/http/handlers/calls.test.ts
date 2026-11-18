import { appError, ErrorCode, err, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import {
  getCallIceServers,
  getCallsStatus,
  postCallLog,
} from '@chat/adapters/inbound/http/handlers/calls.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import { parseCallsEnabled } from '@chat/domain/call.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  withTransaction,
} from '@chat/tests/unit/fakes.js';

/**
 * FR-14, D-153 — the HTTP half of 1-1 calls, and its kill switch: `CALLS_ENABLED=false` makes every
 * `/calls/*` route the 404 of a route that is not there, before authentication and before any read,
 * and that 404 is exactly what the web client's status probe reads as "off".
 */
const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));
const CALL_ID = '0b9f0a56-6a0b-4a64-9a67-0a4b8f7c1e11';

const verifyAccessToken: VerifyAccessToken = async (token) =>
  token === 'alice-token'
    ? ok({ userId: 'user-1', email: 'alice@example.com' })
    : err(appError(ErrorCode.Unauthorised, 'unknown token'));

const makeDeps = (overrides: Partial<ChatDeps> = {}): ChatDeps =>
  withTransaction({
    conversations: new FakeConversationRepository(),
    memberships: new FakeMembershipRepository(),
    messages: new FakeMessageRepository(),
    clock,
    verifyAccessToken,
    ...overrides,
  });

const request = (overrides: Partial<HttpRequest> = {}): HttpRequest => ({
  headers: { authorization: 'Bearer alice-token' },
  params: {},
  query: {},
  body: undefined,
  ...overrides,
});

const logBody = {
  conversationId: '11111111-1111-4111-8111-111111111111',
  callId: CALL_ID,
  media: 'voice',
  outcome: 'missed',
  durationSec: 0,
};

describe('calls switched on', () => {
  it.each([
    ['unset', makeDeps()],
    ['true', makeDeps({ callsEnabled: true })],
  ])('GET /calls/status says enabled (%s)', async (_name, deps) => {
    const response = await getCallsStatus(deps, request());
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ enabled: true });
  });

  it('GET /calls/ice-servers answers STUN', async () => {
    const response = await getCallIceServers(makeDeps({ callsEnabled: true }), request());
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ ttlSec: 0 });
  });

  it('still needs a signed-in caller', async () => {
    const response = await getCallsStatus(makeDeps(), request({ headers: {} }));
    expect(response.status).toBe(401);
  });
});

describe('calls switched off (CALLS_ENABLED=false)', () => {
  const off = () => makeDeps({ callsEnabled: false });

  it('every /calls route answers 404', async () => {
    expect((await getCallsStatus(off(), request())).status).toBe(404);
    expect((await getCallIceServers(off(), request())).status).toBe(404);
    expect((await postCallLog(off(), request({ body: logBody }))).status).toBe(404);
  });

  it('answers 404 before it authenticates, so the probe cannot tell a signed-out caller from a signed-in one', async () => {
    expect((await getCallsStatus(off(), request({ headers: {} }))).status).toBe(404);
  });

  it('writes no call log, and mints no credential', async () => {
    const messages = new FakeMessageRepository();
    let minted = 0;
    const deps = makeDeps({
      callsEnabled: false,
      messages,
      iceRelay: {
        mint: async () => {
          minted += 1;
          return ok(null);
        },
      },
    });

    await postCallLog(deps, request({ body: logBody }));
    await getCallIceServers(deps, request());

    expect(messages.all()).toEqual([]);
    expect(minted).toBe(0);
  });
});

describe('parseCallsEnabled', () => {
  it('is on when unset or empty, and for an explicit yes in any case', () => {
    for (const value of [undefined, '', '  ', 'true', 'TRUE', ' true ', '1', 'on', 'Yes']) {
      expect(parseCallsEnabled(value)).toBe(true);
    }
  });

  it('is off for false, 0, off, no — and for anything it does not understand: a typo fails towards off', () => {
    for (const value of ['false', 'FALSE', ' false ', '0', 'off', 'No', 'flase', 'disabled', 'maybe']) {
      expect(parseCallsEnabled(value)).toBe(false);
    }
  });
});
