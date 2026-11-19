import { describe, expect, it } from 'vitest';
import { en, vi } from '@web/shared/i18n';
import type { CallEndReason, CallPhase } from './call-machine';
import { createCallState, isCallProblem } from './call-machine';
import { callEndKey, callStatusKey } from './call-status';

const REASONS: readonly CallEndReason[] = [
  'hangup',
  'remote-hangup',
  'cancelled',
  'no-answer',
  'declined',
  'declined-by-me',
  'busy',
  'missed',
  'answered-elsewhere',
  'already-answered',
  'unavailable-offline',
  'unavailable-blocked',
  'unavailable-rate-limited',
  'media-denied',
  'media-missing',
  'media-failed',
  'connection-failed',
  'other-tab',
];
const PHASES: readonly CallPhase[] = [
  'idle',
  'outgoing',
  'incoming',
  'connecting',
  'connected',
  'reconnecting',
  'ended',
];

describe('what the call screen says', () => {
  it('has a sentence, in both languages, for every way a call can end', () => {
    for (const reason of REASONS) {
      const key = callEndKey(reason);
      expect(en[key].length).toBeGreaterThan(0);
      expect(vi[key].length).toBeGreaterThan(0);
    }
  });

  it('has a sentence for every phase', () => {
    for (const phase of PHASES) {
      const key = callStatusKey({ ...createCallState('me'), phase });
      expect(en[key].length).toBeGreaterThan(0);
    }
  });

  it('tells "ringing" from "calling" from "starting" for an outgoing call', () => {
    const outgoing = { ...createCallState('me'), phase: 'outgoing' as const };
    expect(callStatusKey({ ...outgoing, acquiringMedia: true })).toBe('call.status.starting');
    expect(callStatusKey(outgoing)).toBe('call.status.calling');
    expect(callStatusKey({ ...outgoing, peerRinging: true })).toBe('call.status.ringing');
  });

  it('marks as problems exactly the ends the person can act on', () => {
    expect(isCallProblem('media-denied')).toBe(true);
    expect(isCallProblem('connection-failed')).toBe(true);
    expect(isCallProblem('hangup')).toBe(false);
    expect(isCallProblem('declined')).toBe(false);
  });
});
