import { describe, expect, it } from 'vitest';
import { callsAvailability } from './calls-availability';

const failure = (status?: number) => ({
  ok: false as const,
  error: { code: 'X', message: 'x', ...(status === undefined ? {} : { status }) },
});

describe('callsAvailability (D-153, the kill switch)', () => {
  it('is on only for an answer that says so', () => {
    expect(callsAvailability({ ok: true, value: { enabled: true } })).toBe('on');
  });

  it('is off for `enabled: false`', () => {
    expect(callsAvailability({ ok: true, value: { enabled: false } })).toBe('off');
  });

  it('is off for a 404 — how a switched-off server (and one older than calls) answers every /calls route', () => {
    expect(callsAvailability(failure(404))).toBe('off');
  });

  it('is unknown, not off, when the request failed some other way — a blip must not be cached as "off"', () => {
    for (const status of [undefined, 401, 429, 500, 502]) {
      expect(callsAvailability(failure(status))).toBe('unknown');
    }
  });
});
