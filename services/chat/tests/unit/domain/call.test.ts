import { describe, expect, it } from 'vitest';
import { MAX_CALL_SECONDS, createCallLog, isCallId } from '@chat/domain/call.js';
import { peerInDirectKey } from '@chat/domain/direct-key.js';

const ID = '0b9f0a56-6a0b-4a64-9a67-0a4b8f7c1e11';

describe('isCallId', () => {
  it('is a UUID and nothing looser: it is also a unique-indexed column', () => {
    expect(isCallId(ID)).toBe(true);
    expect(isCallId(ID.toUpperCase())).toBe(true);
    expect(isCallId('call-1')).toBe(false);
    expect(isCallId(`${ID} `)).toBe(false);
    expect(isCallId(undefined)).toBe(false);
    expect(isCallId(42)).toBe(false);
  });
});

describe('createCallLog (FR-14.2)', () => {
  const base = { callId: ID, media: 'voice' as const };

  it('keeps the length of a completed call, in whole seconds', () => {
    const log = createCallLog({ ...base, outcome: 'completed', durationSec: 192.9 });
    expect(log.ok && log.value.durationSec).toBe(192);
  });

  it('stores a call that did not complete as 0 long, whatever the client sent', () => {
    for (const outcome of ['missed', 'declined'] as const) {
      const log = createCallLog({ ...base, outcome, durationSec: 55 });
      expect(log.ok && log.value.durationSec).toBe(0);
    }
  });

  it('refuses a bad id, a negative length, a length over a day, and NaN', () => {
    expect(createCallLog({ ...base, callId: 'x', outcome: 'missed', durationSec: 0 }).ok).toBe(false);
    expect(createCallLog({ ...base, outcome: 'completed', durationSec: -1 }).ok).toBe(false);
    expect(createCallLog({ ...base, outcome: 'completed', durationSec: MAX_CALL_SECONDS + 1 }).ok).toBe(
      false,
    );
    expect(createCallLog({ ...base, outcome: 'completed', durationSec: Number.NaN }).ok).toBe(false);
    expect(createCallLog({ ...base, outcome: 'completed', durationSec: MAX_CALL_SECONDS }).ok).toBe(true);
  });
});

describe('peerInDirectKey', () => {
  it('is the other of the pair, from either side', () => {
    expect(peerInDirectKey('an:binh', 'an')).toBe('binh');
    expect(peerInDirectKey('an:binh', 'binh')).toBe('an');
  });

  it('is null for someone who is not in the pair, or a key that is not one', () => {
    expect(peerInDirectKey('an:binh', 'chi')).toBeNull();
    expect(peerInDirectKey('nonsense', 'an')).toBeNull();
  });
});
