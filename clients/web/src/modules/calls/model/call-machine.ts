import type {
  CallMediaDto,
  CallOutcomeDto,
  CallSignalDto,
  CallUnavailableReason,
} from '@chat/contract/api/call';

/**
 * The call state machine (FR-14, D-153) — **pure**: no JSX, no hooks, no
 * `RTCPeerConnection`, no clock, no socket. `callReducer(state, event)` returns
 * the next state and a list of **effects**; the controller
 * (`services/call-controller.ts`) performs them and feeds what happens back in
 * as events. That split is the whole point of this file being here (as
 * `chat/model/` is for the message list): "the callee hung up while the camera
 * prompt was open" is a four-line test, not a bug reproduced with two browsers.
 *
 * Time comes in as `now` on each event, never from `Date.now()`.
 *
 * ```
 * idle ─start→ outgoing ─accept→ connecting ─connected→ connected ⇄ reconnecting
 *   └─invite→ incoming ─accept(media ready)→ connecting                  │
 *                                        any ──hangup/timeout/failure──→ ended ─linger→ idle
 * ```
 *
 * One call per tab, and the tab asks `otherTabBusy` of the cross-tab lease
 * (`call-lease.ts`) when it is about to start or to ring.
 */

export const RING_TIMEOUT_MS = 45_000;
export const CONNECT_TIMEOUT_MS = 30_000;
export const RECONNECT_GRACE_MS = 15_000;
/** How long the "call ended" screen stays before the tab is idle again. */
export const ENDED_LINGER_MS = 3_000;
/** Longer when the screen carries an instruction ("allow the microphone"), so it can be read. */
export const PROBLEM_LINGER_MS = 8_000;

export type CallPhase =
  'idle' | 'outgoing' | 'incoming' | 'connecting' | 'connected' | 'reconnecting' | 'ended';

export type CallEndReason =
  | 'hangup'
  | 'remote-hangup'
  | 'cancelled'
  | 'no-answer'
  | 'declined'
  | 'declined-by-me'
  | 'busy'
  | 'missed'
  | 'answered-elsewhere'
  /** BUG-008 — this device pressed Accept, but another device of the same person answered first. */
  | 'already-answered'
  | 'unavailable-offline'
  | 'unavailable-blocked'
  | 'unavailable-rate-limited'
  | 'media-denied'
  | 'media-missing'
  | 'media-failed'
  | 'connection-failed'
  | 'other-tab';

export interface CallState {
  readonly selfUserId: string;
  readonly phase: CallPhase;
  readonly callId: string | null;
  readonly conversationId: string | null;
  readonly peerUserId: string | null;
  readonly direction: 'outgoing' | 'incoming' | null;
  /** What the call was started as. A voice call stays voice: video is not added mid-call in v1. */
  readonly media: CallMediaDto | null;
  /** The camera/microphone prompt is open, or the devices are being opened. */
  readonly acquiringMedia: boolean;
  /** Caller only: the `invite` has actually been sent (it is not while the permission prompt is open). */
  readonly inviteSent: boolean;
  /** Caller only: the other side says a screen is ringing. */
  readonly peerRinging: boolean;
  /** Callee only: the person pressed Accept and the devices are opening. */
  readonly accepting: boolean;
  readonly micMuted: boolean;
  readonly cameraOn: boolean;
  /** A video call was asked for and this device has no usable camera: it carries on as voice. */
  readonly cameraUnavailable: boolean;
  readonly connectedAtMs: number | null;
  /** When the current phase gives up (ring, connect, reconnect, ended-linger); `null` means no deadline. */
  readonly deadlineMs: number | null;
  readonly endReason: CallEndReason | null;
  /** Whole seconds between "connected" and the end, when it connected. */
  readonly durationSec: number | null;
}

export type CallEvent =
  | {
      readonly type: 'start';
      readonly callId: string;
      readonly conversationId: string;
      readonly peerUserId: string;
      readonly media: CallMediaDto;
      readonly now: number;
      /** Another tab of this browser is in a call. */
      readonly otherTabBusy: boolean;
    }
  | { readonly type: 'media-ready'; readonly hasVideo: boolean; readonly now: number }
  | { readonly type: 'media-failed'; readonly reason: 'denied' | 'missing' | 'failed'; readonly now: number }
  | {
      readonly type: 'signal';
      readonly fromUserId: string;
      readonly conversationId: string;
      readonly callId: string;
      readonly signal: CallSignalDto;
      readonly now: number;
      readonly otherTabBusy: boolean;
    }
  | { readonly type: 'accept'; readonly now: number }
  | { readonly type: 'decline'; readonly now: number }
  | { readonly type: 'hangup'; readonly now: number }
  | { readonly type: 'toggle-mic' }
  | { readonly type: 'toggle-camera' }
  | {
      readonly type: 'peer-state';
      readonly state: 'connected' | 'disconnected' | 'failed';
      readonly now: number;
    }
  | { readonly type: 'tick'; readonly now: number }
  | { readonly type: 'dismiss' };

export type CallEffect =
  | { readonly type: 'acquire-media'; readonly video: boolean }
  | {
      readonly type: 'send';
      readonly conversationId: string;
      readonly callId: string;
      readonly signal: CallSignalDto;
    }
  | { readonly type: 'negotiate'; readonly role: 'caller' | 'callee' }
  | { readonly type: 'pc-signal'; readonly signal: CallSignalDto }
  | { readonly type: 'close-peer' }
  | { readonly type: 'set-mic'; readonly enabled: boolean }
  | { readonly type: 'set-camera'; readonly enabled: boolean }
  | { readonly type: 'ring'; readonly mode: 'incoming' | 'outgoing' | 'stop' }
  | { readonly type: 'lease'; readonly action: 'acquire' | 'release' }
  | {
      readonly type: 'log-call';
      readonly conversationId: string;
      readonly callId: string;
      readonly media: CallMediaDto;
      readonly outcome: CallOutcomeDto;
      readonly durationSec: number;
    };

export interface CallStep {
  readonly state: CallState;
  readonly effects: readonly CallEffect[];
}

export const createCallState = (selfUserId: string): CallState => ({
  selfUserId,
  phase: 'idle',
  callId: null,
  conversationId: null,
  peerUserId: null,
  direction: null,
  media: null,
  acquiringMedia: false,
  inviteSent: false,
  peerRinging: false,
  accepting: false,
  micMuted: false,
  cameraOn: false,
  cameraUnavailable: false,
  connectedAtMs: null,
  deadlineMs: null,
  endReason: null,
  durationSec: null,
});

/**
 * Reasons the person must be told about in words they can act on, as opposed to an
 * ordinary hang-up: the ended screen stays up longer and is drawn as a problem.
 */
export function isCallProblem(reason: CallEndReason | null): boolean {
  switch (reason) {
    case 'media-denied':
    case 'media-missing':
    case 'media-failed':
    case 'connection-failed':
    case 'other-tab':
    case 'unavailable-blocked':
    case 'unavailable-rate-limited':
    case 'unavailable-offline':
      return true;
    default:
      return false;
  }
}

/** Anything between "ringing" and "talking": the tab holds the call lease and the screen is a call. */
export const isCallLive = (state: CallState): boolean => state.phase !== 'idle' && state.phase !== 'ended';

const step = (state: CallState, ...effects: CallEffect[]): CallStep => ({ state, effects });
const same = (state: CallState): CallStep => ({ state, effects: [] });

/** The reasons that mean the caller's `invite` never reached a person, so there is nothing to log. */
const UNLOGGED: ReadonlySet<CallEndReason> = new Set([
  'media-denied',
  'media-missing',
  'media-failed',
  'other-tab',
  'answered-elsewhere',
  'already-answered',
  'unavailable-blocked',
  'unavailable-rate-limited',
]);

const UNAVAILABLE_REASON: Readonly<Record<CallUnavailableReason, CallEndReason>> = {
  offline: 'unavailable-offline',
  blocked: 'unavailable-blocked',
  rate_limited: 'unavailable-rate-limited',
};

/**
 * Ends the person chose themselves, or that happened in another tab: there is
 * nothing to read, so the screen goes straight back to the thread instead of
 * holding a "Call ended" they just caused.
 */
const QUIET: ReadonlySet<CallEndReason> = new Set([
  'hangup',
  'cancelled',
  'declined-by-me',
  'answered-elsewhere',
]);

const send = (state: CallState, signal: CallSignalDto): CallEffect => ({
  type: 'send',
  conversationId: state.conversationId ?? '',
  callId: state.callId ?? '',
  signal,
});

/**
 * Every way a call ends goes through here, so each one tears the same things
 * down (peer connection, ringtone, tab lease) and the caller writes the call
 * log **exactly once** (FR-14.2): only the outgoing side logs, and only when
 * the invite really went out.
 */
const end = (state: CallState, reason: CallEndReason, now: number, ...before: CallEffect[]): CallStep => {
  const durationSec =
    state.connectedAtMs === null ? null : Math.max(0, Math.floor((now - state.connectedAtMs) / 1000));

  const effects: CallEffect[] = [
    ...before,
    { type: 'ring', mode: 'stop' },
    { type: 'close-peer' },
    { type: 'lease', action: 'release' },
  ];

  if (
    state.direction === 'outgoing' &&
    state.inviteSent &&
    state.callId !== null &&
    state.conversationId !== null &&
    state.media !== null &&
    !UNLOGGED.has(reason)
  ) {
    const outcome: CallOutcomeDto =
      state.connectedAtMs !== null ? 'completed' : reason === 'declined' ? 'declined' : 'missed';
    effects.push({
      type: 'log-call',
      conversationId: state.conversationId,
      callId: state.callId,
      media: state.media,
      outcome,
      durationSec: outcome === 'completed' ? (durationSec ?? 0) : 0,
    });
  }

  if (QUIET.has(reason)) return { state: createCallState(state.selfUserId), effects };

  return {
    state: {
      ...state,
      phase: 'ended',
      acquiringMedia: false,
      accepting: false,
      peerRinging: false,
      deadlineMs: now + (isCallProblem(reason) ? PROBLEM_LINGER_MS : ENDED_LINGER_MS),
      endReason: reason,
      durationSec,
    },
    effects,
  };
};

const beginIncoming = (
  selfUserId: string,
  event: Extract<CallEvent, { type: 'signal' }> & { signal: { kind: 'invite' } },
): CallState => ({
  ...createCallState(selfUserId),
  phase: 'incoming',
  callId: event.callId,
  conversationId: event.conversationId,
  peerUserId: event.fromUserId,
  direction: 'incoming',
  media: event.signal.media,
  deadlineMs: event.now + RING_TIMEOUT_MS,
});

const acceptIncoming = (state: CallState): CallStep =>
  step(
    { ...state, accepting: true, acquiringMedia: true, deadlineMs: null },
    { type: 'ring', mode: 'stop' },
    { type: 'acquire-media', video: state.media === 'video' },
  );

export function callReducer(state: CallState, event: CallEvent): CallStep {
  switch (event.type) {
    case 'start':
      return onStart(state, event);
    case 'signal':
      return onSignal(state, event);
    case 'media-ready':
      return onMediaReady(state, event);
    case 'media-failed':
      return onMediaFailed(state, event);

    case 'accept':
      return state.phase === 'incoming' && !state.accepting ? acceptIncoming(state) : same(state);

    case 'decline':
    case 'hangup':
      return onHangUp(state, event.now);

    case 'toggle-mic': {
      if (!isCallLive(state)) return same(state);
      const micMuted = !state.micMuted;
      return step({ ...state, micMuted }, { type: 'set-mic', enabled: !micMuted });
    }
    case 'toggle-camera': {
      if (!isCallLive(state) || state.media !== 'video' || state.cameraUnavailable) return same(state);
      const cameraOn = !state.cameraOn;
      return step({ ...state, cameraOn }, { type: 'set-camera', enabled: cameraOn });
    }

    case 'peer-state':
      return onPeerState(state, event);
    case 'tick':
      return onTick(state, event.now);
    case 'dismiss':
      return state.phase === 'ended' ? same(createCallState(state.selfUserId)) : same(state);
  }
}

function onStart(state: CallState, event: Extract<CallEvent, { type: 'start' }>): CallStep {
  if (state.phase !== 'idle' && state.phase !== 'ended') return same(state);
  const fresh: CallState = {
    ...createCallState(state.selfUserId),
    phase: 'outgoing',
    callId: event.callId,
    conversationId: event.conversationId,
    peerUserId: event.peerUserId,
    direction: 'outgoing',
    media: event.media,
    acquiringMedia: true,
  };
  // The tab that is not in the call must not start a second one: the person
  // would be talking in one tab and ringing from another.
  if (event.otherTabBusy) return end(fresh, 'other-tab', event.now);

  // The `invite` is sent only once the devices are open, so a refused
  // permission never rings the other person for a call nobody can take.
  return step(
    fresh,
    { type: 'lease', action: 'acquire' },
    { type: 'acquire-media', video: event.media === 'video' },
  );
}

function onMediaReady(state: CallState, event: Extract<CallEvent, { type: 'media-ready' }>): CallStep {
  if (!state.acquiringMedia) return same(state);
  const wantedVideo = state.media === 'video';
  const base: CallState = {
    ...state,
    acquiringMedia: false,
    cameraOn: event.hasVideo,
    cameraUnavailable: wantedVideo && !event.hasVideo,
  };

  if (state.direction === 'outgoing' && state.phase === 'outgoing') {
    return step(
      { ...base, inviteSent: true, deadlineMs: event.now + RING_TIMEOUT_MS },
      send(state, { kind: 'invite', media: state.media ?? 'voice' }),
      { type: 'ring', mode: 'outgoing' },
    );
  }

  if (state.direction === 'incoming' && state.phase === 'incoming' && state.accepting) {
    return step(
      { ...base, phase: 'connecting', accepting: false, deadlineMs: event.now + CONNECT_TIMEOUT_MS },
      { type: 'lease', action: 'acquire' },
      send(state, { kind: 'accept' }),
      { type: 'negotiate', role: 'callee' },
    );
  }
  return same(state);
}

function onMediaFailed(state: CallState, event: Extract<CallEvent, { type: 'media-failed' }>): CallStep {
  if (!state.acquiringMedia) return same(state);
  const reason: CallEndReason =
    event.reason === 'denied'
      ? 'media-denied'
      : event.reason === 'missing'
        ? 'media-missing'
        : 'media-failed';
  // A callee who could not open the devices has answered no: tell the caller, so they do not ring out.
  if (state.direction === 'incoming') return end(state, reason, event.now, send(state, { kind: 'decline' }));
  return end(state, reason, event.now);
}

function onHangUp(state: CallState, now: number): CallStep {
  switch (state.phase) {
    case 'outgoing':
      // Nothing was sent while the permission prompt was open, so there is nothing to cancel.
      return end(state, 'cancelled', now, ...(state.inviteSent ? [send(state, { kind: 'cancel' })] : []));
    case 'incoming':
      return end(state, 'declined-by-me', now, send(state, { kind: 'decline' }));
    case 'connecting':
    case 'connected':
    case 'reconnecting':
      return end(state, 'hangup', now, send(state, { kind: 'hangup' }));
    default:
      return same(state);
  }
}

function onPeerState(state: CallState, event: Extract<CallEvent, { type: 'peer-state' }>): CallStep {
  const inCall =
    state.phase === 'connecting' || state.phase === 'connected' || state.phase === 'reconnecting';
  if (!inCall) return same(state);

  if (event.state === 'failed') {
    return end(state, 'connection-failed', event.now, send(state, { kind: 'hangup' }));
  }
  if (event.state === 'connected') {
    if (state.phase === 'connected') return same(state);
    return same({
      ...state,
      phase: 'connected',
      connectedAtMs: state.connectedAtMs ?? event.now,
      deadlineMs: null,
    });
  }
  // `disconnected` is often a blip the browser recovers from by itself: wait a grace period before giving up.
  if (state.phase === 'connected') {
    return same({ ...state, phase: 'reconnecting', deadlineMs: event.now + RECONNECT_GRACE_MS });
  }
  return same(state);
}

function onTick(state: CallState, now: number): CallStep {
  if (state.deadlineMs === null || now < state.deadlineMs) return same(state);
  switch (state.phase) {
    case 'ended':
      return same(createCallState(state.selfUserId));
    case 'outgoing':
      return end(state, 'no-answer', now, ...(state.inviteSent ? [send(state, { kind: 'cancel' })] : []));
    case 'incoming':
      return end(state, 'missed', now);
    case 'connecting':
    case 'reconnecting':
      return end(state, 'connection-failed', now, send(state, { kind: 'hangup' }));
    default:
      return same(state);
  }
}

function onSignal(state: CallState, event: Extract<CallEvent, { type: 'signal' }>): CallStep {
  const { signal } = event;

  if (signal.kind === 'invite') return onInvite(state, event, signal.media);

  // Everything else belongs to the call this tab is in. A frame for any other
  // call (a stale cancel, another tab's call, a hangup after we ended) is not ours.
  if (state.callId !== event.callId || state.conversationId !== event.conversationId) return same(state);

  // BUG-008 — the server's word that this device's own answer lost to another device of the same
  // person (`fromUserId` is the answerer themselves; only this connection is told). A device that
  // was only ringing leaves quietly; one that pressed Accept is told, in words, that the call was
  // already answered — instead of sitting in "connecting" until it fails with a connection error.
  // Never ends a call that is already connected: the claim is decided before any media flows.
  if (signal.kind === 'answered') {
    if (state.direction !== 'incoming') return same(state);
    if (state.phase === 'incoming' && !state.accepting) return end(state, 'answered-elsewhere', event.now);
    if (state.phase === 'incoming' || state.phase === 'connecting') {
      return end(state, 'already-answered', event.now);
    }
    return same(state);
  }

  // The answerer's *other* tab answered first: this tab stops ringing, quietly, and logs nothing.
  if (event.fromUserId === state.selfUserId) {
    if (
      (signal.kind === 'accept' || signal.kind === 'decline') &&
      state.phase === 'incoming' &&
      !state.accepting
    ) {
      return end(state, 'answered-elsewhere', event.now);
    }
    return same(state);
  }
  if (event.fromUserId !== state.peerUserId) return same(state);

  switch (signal.kind) {
    case 'ringing':
      return state.phase === 'outgoing' ? same({ ...state, peerRinging: true }) : same(state);
    case 'accept':
      if (state.phase !== 'outgoing' || state.acquiringMedia) return same(state);
      return step(
        { ...state, phase: 'connecting', peerRinging: false, deadlineMs: event.now + CONNECT_TIMEOUT_MS },
        { type: 'ring', mode: 'stop' },
        { type: 'negotiate', role: 'caller' },
      );
    case 'decline':
      return state.phase === 'outgoing' ? end(state, 'declined', event.now) : same(state);
    case 'busy':
      return state.phase === 'outgoing' ? end(state, 'busy', event.now) : same(state);
    case 'cancel':
      return state.phase === 'incoming' ? end(state, 'missed', event.now) : same(state);
    case 'hangup':
      return state.phase === 'connecting' || state.phase === 'connected' || state.phase === 'reconnecting'
        ? end(state, 'remote-hangup', event.now)
        : same(state);
    case 'offer':
    case 'answer':
    case 'ice':
      return state.phase === 'connecting' || state.phase === 'connected' || state.phase === 'reconnecting'
        ? step(state, { type: 'pc-signal', signal })
        : same(state);
    case 'unavailable':
      return state.phase === 'outgoing'
        ? end(state, UNAVAILABLE_REASON[signal.reason], event.now)
        : same(state);
    default:
      // A signal kind a newer server added: not this client's to act on, and never a reason to throw.
      return same(state);
  }
}

function onInvite(
  state: CallState,
  event: Extract<CallEvent, { type: 'signal' }>,
  media: CallMediaDto,
): CallStep {
  const invite = { ...event, signal: { kind: 'invite' as const, media } };
  const busyReply = (): CallStep =>
    step(state, {
      type: 'send',
      conversationId: event.conversationId,
      callId: event.callId,
      signal: { kind: 'busy' },
    });

  // A retransmitted invite for the call already ringing is not a second call.
  if (state.callId === event.callId) return same(state);

  if (state.phase === 'idle' || state.phase === 'ended') {
    // Another tab of this browser is in a call: *that* tab answers `busy`; this one must stay silent,
    // or the same person would be told busy twice and ring in the idle tab as well.
    if (event.otherTabBusy) return same(state);
    // The lease is taken when the call is *answered*, not when it rings: both tabs of a browser may
    // ring, and the answerer's other sockets are told `accept` so the first answer wins.
    return step(
      beginIncoming(state.selfUserId, invite),
      {
        type: 'send',
        conversationId: event.conversationId,
        callId: event.callId,
        signal: { kind: 'ringing' },
      },
      { type: 'ring', mode: 'incoming' },
    );
  }

  // Both people pressed call at the same moment. Without a rule both would answer
  // `busy` and neither call would happen. The lower user id keeps its own call and
  // ignores the other's invite; the higher one drops its own and answers.
  const crossing =
    state.phase === 'outgoing' &&
    event.conversationId === state.conversationId &&
    event.fromUserId === state.peerUserId;
  if (crossing) {
    if (state.selfUserId < event.fromUserId) return same(state);
    const answering = acceptIncoming(beginIncoming(state.selfUserId, invite));
    return {
      state: answering.state,
      effects: [{ type: 'close-peer' }, { type: 'ring', mode: 'stop' }, ...answering.effects],
    };
  }

  return busyReply();
}
