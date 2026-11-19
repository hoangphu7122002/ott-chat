import { describe, expect, it } from 'vitest';
import {
  PENDING_CODE_TTL_MS,
  afterCodeRequest,
  classifyAuthError,
  isOAuthSession,
  parsePending,
  readAuthMethods,
  resumeAwaiting,
  retryAfterSeconds,
  sentAtAfter,
  serialisePending,
  toCodeRequestOutcome,
  toVerifyOutcome,
} from './googleCode';

/** A token shaped like GoTrue's: only the payload matters here. */
const tokenWith = (claims: unknown): string => {
  const b64 = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(claims)}.signature`;
};

describe('which session is Google’s (amr)', () => {
  it('an OAuth session is recognised, so it is never treated as signed in', () => {
    const methods = readAuthMethods(tokenWith({ amr: [{ method: 'oauth', timestamp: 1 }] }));
    expect(methods).toEqual(['oauth']);
    expect(isOAuthSession(methods)).toBe(true);
  });

  it('the session verifyOtp creates, and a password one, are not OAuth: a reload keeps them', () => {
    expect(isOAuthSession(readAuthMethods(tokenWith({ amr: [{ method: 'otp', timestamp: 1 }] })))).toBe(
      false,
    );
    expect(isOAuthSession(readAuthMethods(tokenWith({ amr: [{ method: 'password' }] })))).toBe(false);
  });

  it('reads the older string form of the claim', () => {
    expect(isOAuthSession(readAuthMethods(tokenWith({ amr: ['oauth'] })))).toBe(true);
  });

  it('a token it cannot read is not Google’s (failing closed would sign out everyone)', () => {
    for (const token of ['', 'abc', 'a.b.c', tokenWith({}), tokenWith({ amr: 'oauth' }), 'mock:a@x.test']) {
      expect(readAuthMethods(token)).toBeNull();
      expect(isOAuthSession(readAuthMethods(token))).toBe(false);
    }
  });
});

describe('classifyAuthError', () => {
  it('429 and the rate-limit codes and sentences are a rate limit', () => {
    expect(classifyAuthError({ status: 429 })).toBe('rate-limited');
    expect(classifyAuthError({ code: 'over_email_send_rate_limit' })).toBe('rate-limited');
    expect(classifyAuthError({ message: 'email rate limit exceeded' })).toBe('rate-limited');
    expect(
      classifyAuthError({ message: 'For security purposes, you can only request this after 42 seconds.' }),
    ).toBe('rate-limited');
  });

  it('a request that never reached the server is a network failure', () => {
    expect(classifyAuthError({ name: 'AuthRetryableFetchError', status: 0 })).toBe('network');
    expect(classifyAuthError({ message: 'Failed to fetch' })).toBe('network');
  });

  it('anything else is a plain refusal', () => {
    expect(classifyAuthError({ message: 'Signups not allowed for otp', status: 422 })).toBe('rejected');
    expect(classifyAuthError({ message: 'Token has expired or is invalid', status: 403 })).toBe('rejected');
  });
});

describe('outcomes', () => {
  it('names the wait Supabase gives', () => {
    expect(retryAfterSeconds('you can only request this after 42 seconds.')).toBe(42);
    expect(retryAfterSeconds('email rate limit exceeded')).toBeNull();
    expect(
      toCodeRequestOutcome({ status: 429, message: 'you can only request this after 7 seconds.' }),
    ).toEqual({ ok: false, reason: 'rate-limited', retryAfterSeconds: 7 });
    expect(toCodeRequestOutcome(null)).toEqual({ ok: true });
  });

  it('a wrong or expired code is `invalid`; a rate limit and a dead network keep their names', () => {
    expect(toVerifyOutcome(null)).toEqual({ ok: true });
    expect(toVerifyOutcome({ status: 403, message: 'Token has expired or is invalid' })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(toVerifyOutcome({ status: 429 })).toEqual({ ok: false, reason: 'rate-limited' });
    expect(toVerifyOutcome({ message: 'Failed to fetch' })).toEqual({ ok: false, reason: 'network' });
  });
});

describe('sentAtAfter and afterCodeRequest: the moment the countdown counts from', () => {
  const now = 1_000_000;

  it('a sent code starts a full 60 s from now', () => {
    expect(sentAtAfter({ ok: true }, now, null)).toBe(now);
    expect(afterCodeRequest('a@x.test', { ok: true }, now)).toEqual({
      email: 'a@x.test',
      sentAt: now,
      notice: null,
    });
  });

  it('a rate limit that names its wait leaves exactly that wait on the clock', () => {
    const sentAt = sentAtAfter({ ok: false, reason: 'rate-limited', retryAfterSeconds: 20 }, now, null);
    expect(sentAt).toBe(now - 40_000);
  });

  it('a rate limit that names none (the hourly limit) waits the full window, and says so', () => {
    expect(afterCodeRequest('a@x.test', { ok: false, reason: 'rate-limited' }, now)).toEqual({
      email: 'a@x.test',
      sentAt: now,
      notice: 'rate-limited',
    });
  });

  it('a request that sent nothing leaves "send a new code" available at once', () => {
    expect(afterCodeRequest('a@x.test', { ok: false, reason: 'network' }, now)).toEqual({
      email: 'a@x.test',
      sentAt: null,
      notice: 'network',
    });
    expect(sentAtAfter({ ok: false, reason: 'rejected' }, now, 123)).toBe(123);
  });
});

describe('the marker that lets a reload find the code step again', () => {
  const now = 5_000_000;
  const pending = { email: 'a@x.test', startedAt: now - 1000, sentAt: now - 500 };

  it('round-trips, and resumes without a notice', () => {
    const back = parsePending(serialisePending(pending), now);
    expect(back).toEqual(pending);
    expect(resumeAwaiting(pending)).toEqual({ email: 'a@x.test', sentAt: now - 500, notice: null });
  });

  it('keeps "no code sent yet" (null) as it is', () => {
    expect(parsePending(serialisePending({ ...pending, sentAt: null }), now)?.sentAt).toBeNull();
  });

  it('a flow older than a code can live restarts cleanly', () => {
    const old = { ...pending, startedAt: now - PENDING_CODE_TTL_MS - 1 };
    expect(parsePending(serialisePending(old), now)).toBeNull();
  });

  it('anything damaged restarts cleanly instead of throwing', () => {
    for (const raw of [null, '', 'not json', '{}', '[]', '{"email":3,"startedAt":1,"sentAt":null}']) {
      expect(parsePending(raw, now)).toBeNull();
    }
    expect(parsePending(serialisePending({ ...pending, email: 'nobody' }), now)).toBeNull();
  });
});
