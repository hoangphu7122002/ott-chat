import { PROBLEM_LINGER_MS } from './call-machine';
import type { CallState } from './call-machine';

/** How long "Call again" stays disabled after the callee turned out to be offline. */
export const REDIAL_COOLDOWN_MS = 3_000;

/** The failed call is "the other person is offline": the screen explains it and offers next steps. */
export const isOfflineEnd = (state: CallState): boolean =>
  state.phase === 'ended' && state.endReason === 'unavailable-offline';

/** When the ended screen was reached — the machine stamps `deadline = failure + linger`. */
export const endedAtMs = (state: CallState): number | null =>
  state.phase === 'ended' && state.deadlineMs !== null ? state.deadlineMs - PROBLEM_LINGER_MS : null;

/** Whole seconds until "Call again" is enabled; 0 means it is. */
export function redialSecondsLeft(state: CallState, nowMs: number): number {
  const endedAt = endedAtMs(state);
  if (endedAt === null) return 0;
  return Math.max(0, Math.ceil((endedAt + REDIAL_COOLDOWN_MS - nowMs) / 1000));
}

/** Only a call with a known peer, conversation and media can be dialled again. */
export const canRedial = (state: CallState): boolean =>
  isOfflineEnd(state) && state.conversationId !== null && state.peerUserId !== null && state.media !== null;
