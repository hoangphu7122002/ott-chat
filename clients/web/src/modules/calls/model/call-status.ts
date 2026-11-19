import type { MessageKey } from '@web/shared/i18n';
import type { CallEndReason, CallState } from './call-machine';

/**
 * What the call screen says, as catalogue keys — pure, so every state has a
 * sentence and a test can prove none is missing. The words themselves are in
 * `shared/i18n` (vi + en); this decides *which*.
 */

/** The status line while a call is live. */
export function callStatusKey(state: CallState): MessageKey {
  switch (state.phase) {
    case 'outgoing':
      if (state.acquiringMedia) return 'call.status.starting';
      return state.peerRinging ? 'call.status.ringing' : 'call.status.calling';
    case 'incoming':
      return state.accepting ? 'call.status.starting' : 'call.status.incomingRinging';
    case 'connecting':
      return 'call.status.connecting';
    case 'connected':
      return 'call.status.connected';
    case 'reconnecting':
      return 'call.status.reconnecting';
    case 'ended':
      return callEndKey(state.endReason);
    case 'idle':
      return 'call.status.connecting';
  }
}

/** Why a call ended, in words. `null` (should not happen) reads as a plain "ended". */
export function callEndKey(reason: CallEndReason | null): MessageKey {
  switch (reason) {
    case 'hangup':
    case 'remote-hangup':
    case 'cancelled':
    case 'declined-by-me':
    case 'answered-elsewhere':
    case null:
      return 'call.end.ended';
    case 'no-answer':
      return 'call.end.noAnswer';
    case 'declined':
      return 'call.end.declined';
    case 'busy':
      return 'call.end.busy';
    case 'missed':
      return 'call.end.missed';
    case 'unavailable-offline':
      return 'call.end.offline';
    case 'unavailable-blocked':
      return 'call.end.blocked';
    case 'unavailable-rate-limited':
      return 'call.end.rateLimited';
    case 'media-denied':
      return 'call.end.mediaDenied';
    case 'media-missing':
      return 'call.end.mediaMissing';
    case 'media-failed':
      return 'call.end.mediaFailed';
    case 'connection-failed':
      return 'call.end.connectionFailed';
    case 'other-tab':
      return 'call.end.otherTab';
    case 'already-answered':
      return 'call.end.alreadyAnswered';
  }
}
