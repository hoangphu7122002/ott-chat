import { describe, expect, it } from 'vitest';
import {
  appError,
  createMemoryRateCounter,
  createRateLimiter,
  ErrorCode,
  err,
  fixedClock,
  ok,
} from '@ott/kernel';
import { getIceServers } from '@chat/application/get-ice-servers.js';
import { CHAT_RATE_DEFAULTS } from '@chat/application/rate-rules.js';
import type { IceRelayProvider } from '@chat/application/ports.js';

const relay: IceRelayProvider = {
  mint: async () =>
    ok({ servers: [{ urls: ['turn:t.example:3478'], username: 'u', credential: 'c' }], ttlSec: 3600 }),
};

describe('getIceServers (FR-14.3)', () => {
  it('is STUN only when no relay is configured', async () => {
    const result = await getIceServers({}, { userId: 'an' });
    expect(result.ok && result.value.iceServers).toHaveLength(1);
    expect(result.ok && result.value.iceServers[0]?.urls[0]).toMatch(/^stun:/);
    expect(result.ok && result.value.ttlSec).toBe(0);
  });

  it('adds the relay with its lifetime when one is configured', async () => {
    const result = await getIceServers({ relay }, { userId: 'an' });
    expect(result.ok && result.value.iceServers.map((s) => s.urls[0])).toEqual([
      'stun:stun.l.google.com:19302',
      'turn:t.example:3478',
    ]);
    expect(result.ok && result.value.ttlSec).toBe(3600);
  });

  it('degrades to STUN only when the relay cannot be minted — a call must still start', async () => {
    const broken: IceRelayProvider = { mint: async () => err(appError(ErrorCode.Internal, 'down')) };
    const warnings: string[] = [];
    const result = await getIceServers({ relay: broken, warn: (m) => warnings.push(m) }, { userId: 'an' });
    expect(result.ok && result.value.iceServers).toHaveLength(1);
    // Not silent: the failure reaches the log, with the adapter's own (scrubbed) message.
    expect(warnings).toEqual([expect.stringContaining('down')]);
  });

  it('says nothing when no relay is configured, and nothing when it works', async () => {
    const warnings: string[] = [];
    await getIceServers({ warn: (m) => warnings.push(m) }, { userId: 'an' });
    await getIceServers({ relay, warn: (m) => warnings.push(m) }, { userId: 'an' });
    expect(warnings).toEqual([]);
  });

  it('is rate-limited per user (D-148)', async () => {
    const limiter = createRateLimiter({
      counter: createMemoryRateCounter(),
      clock: fixedClock(new Date('2026-01-01T00:00:00Z')),
      rules: { ...CHAT_RATE_DEFAULTS, 'chat.callIceServers': { limit: 1, windowSec: 60 } },
    });
    expect((await getIceServers({ relay, limiter }, { userId: 'an' })).ok).toBe(true);
    const second = await getIceServers({ relay, limiter }, { userId: 'an' });
    expect(second.ok).toBe(false);
    expect((await getIceServers({ relay, limiter }, { userId: 'binh' })).ok).toBe(true);
  });
});
