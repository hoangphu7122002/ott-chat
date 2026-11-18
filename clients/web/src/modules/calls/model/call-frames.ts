import type { CallFrame, CallIntentFrame, SocketFrame } from '@chat/contract/api/socket';
import type { CallSignalDto } from '@chat/contract/api/call';
import type { CallEvent } from './call-machine';

/** The one narrowing a `SocketFrame` needs to become a call event. */
export const isCallFrame = (frame: SocketFrame): frame is CallFrame => frame.type === 'call';

/**
 * A relayed call frame as the machine's `signal` event. `otherTabBusy` and `now`
 * are the controller's to know, so they are parameters rather than reads.
 */
export function frameToEvent(frame: CallFrame, now: number, otherTabBusy: boolean): CallEvent {
  return {
    type: 'signal',
    fromUserId: frame.fromUserId,
    conversationId: frame.conversationId,
    callId: frame.callId,
    signal: frame.signal,
    now,
    otherTabBusy,
  };
}

/** What a `send` effect puts on the socket. The server adds who it is from; the client never says. */
export function intentFrame(conversationId: string, callId: string, signal: CallSignalDto): CallIntentFrame {
  return { type: 'call', conversationId, callId, signal };
}

/** Browser `RTCIceCandidate`/`RTCIceCandidateInit` → the contract's candidate, with no field the server does not take. */
export function candidateToDto(init: {
  readonly candidate?: string | undefined;
  readonly sdpMid?: string | null | undefined;
  readonly sdpMLineIndex?: number | null | undefined;
  readonly usernameFragment?: string | null | undefined;
}): {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
} {
  return {
    candidate: init.candidate ?? '',
    ...(init.sdpMid === undefined ? {} : { sdpMid: init.sdpMid }),
    ...(init.sdpMLineIndex === undefined ? {} : { sdpMLineIndex: init.sdpMLineIndex }),
    ...(init.usernameFragment === undefined ? {} : { usernameFragment: init.usernameFragment }),
  };
}
