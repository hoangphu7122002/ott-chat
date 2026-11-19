import { describe, expect, it } from 'vitest';
import { createCallState, PROBLEM_LINGER_MS } from './call-machine';
import type { CallState } from './call-machine';
import { canRedial, isOfflineEnd, redialSecondsLeft, REDIAL_COOLDOWN_MS } from './call-unavailable';

const T0 = 5_000_000;
const offline: CallState = {
  ...createCallState('an'),
  phase: 'ended',
  conversationId: 'c1',
  peerUserId: 'binh',
  media: 'video',
  endReason: 'unavailable-offline',
  deadlineMs: T0 + PROBLEM_LINGER_MS,
};

describe('offline end', () => {
  it('is recognised only for the offline reason', () => {
    expect(isOfflineEnd(offline)).toBe(true);
    expect(isOfflineEnd({ ...offline, endReason: 'busy' })).toBe(false);
    expect(isOfflineEnd({ ...offline, phase: 'outgoing' })).toBe(false);
  });

  it('counts the redial cooldown down to zero', () => {
    expect(redialSecondsLeft(offline, T0)).toBe(3);
    expect(redialSecondsLeft(offline, T0 + 1)).toBe(3);
    expect(redialSecondsLeft(offline, T0 + 1001)).toBe(2);
    expect(redialSecondsLeft(offline, T0 + REDIAL_COOLDOWN_MS)).toBe(0);
    expect(redialSecondsLeft(offline, T0 + 60_000)).toBe(0);
  });

  it('can be redialled only with a peer, conversation and media', () => {
    expect(canRedial(offline)).toBe(true);
    expect(canRedial({ ...offline, media: null })).toBe(false);
    expect(canRedial({ ...offline, peerUserId: null })).toBe(false);
  });
});
