import type { CallLogRequestDto, IceServerDto } from '@chat/contract/api/call';
import type { CallFrame, CallIntentFrame } from '@chat/contract/api/socket';
import type { CallMediaDto, CallSignalDto } from '@chat/contract/api/call';
import { callReducer, createCallState, isCallLive } from '@web/modules/calls/model/call-machine';
import type { CallEffect, CallEvent, CallState } from '@web/modules/calls/model/call-machine';
import { candidateToDto, frameToEvent, intentFrame } from '@web/modules/calls/model/call-frames';
import { FALLBACK_ICE_SERVERS, toRtcIceServers } from '@web/modules/calls/model/ice-servers';
import { isHeldByOtherTab, LEASE_RENEW_MS, parseLease } from '@web/modules/calls/model/call-lease';
import { classifyMediaError } from './rtc';
import type { MediaConstraints, PeerConnectionLike } from './rtc';

/**
 * The call controller (FR-14, D-153): everything between the pure state machine
 * and the outside world. It owns the one `RTCPeerConnection` of a tab, the local
 * media, the ringtone and the tab's lease — the things a reducer cannot hold —
 * and does exactly what the machine's **effects** say. It decides nothing about
 * *whether*; `call-machine.ts` does. Every outside dependency is injected, so
 * `call-controller.test.ts` drives two controllers over an in-memory socket and a
 * fake `RTCPeerConnection`.
 */

export interface Ringtone {
  /** Starts ringing. Resolves `blocked: true` when the browser refused sound (no user gesture yet): the screen then shows its visual fallback. */
  start(mode: 'incoming' | 'outgoing'): Promise<{ readonly blocked: boolean }>;
  stop(): void;
}

export interface LeaseStore {
  read(): string | null;
  write(value: string | null): void;
}

export interface CallSnapshot {
  readonly state: CallState;
  readonly localStream: MediaStream | null;
  readonly remoteStream: MediaStream | null;
  /** Ringing was asked for and the browser would not play it. */
  readonly soundBlocked: boolean;
}

export interface CallControllerDeps {
  readonly selfUserId: string;
  readonly tabId: string;
  now(): number;
  newCallId(): string;
  send(frame: CallIntentFrame): void;
  loadIceServers(): Promise<readonly IceServerDto[]>;
  logCall(request: CallLogRequestDto, options?: { readonly keepalive?: boolean }): Promise<unknown>;
  createPeerConnection(config: { readonly iceServers: RTCIceServer[] }): PeerConnectionLike;
  getUserMedia(constraints: MediaConstraints): Promise<MediaStream>;
  readonly lease: LeaseStore;
  readonly ringtone: Ringtone;
  onChange(snapshot: CallSnapshot): void;
  /** Overridable so a test never waits on a real timer. */
  setInterval?(run: () => void, ms: number): unknown;
  clearInterval?(handle: unknown): void;
}

export interface CallController {
  start(conversationId: string, peerUserId: string, media: CallMediaDto): void;
  accept(): void;
  decline(): void;
  hangup(): void;
  toggleMic(): void;
  toggleCamera(): void;
  dismiss(): void;
  /** A `call` frame the socket delivered. */
  handleFrame(frame: CallFrame): void;
  /** The person tapped "turn the ringtone on": try the ring again, now that a gesture has happened. */
  retryRing(): void;
  /** The tab is closing: hang up, and let the call log outlive the page. */
  closing(): void;
  /** Runs the clock-driven part (ring and reconnect timeouts); the controller calls it itself once a second while a call is on. */
  tick(): void;
  snapshot(): CallSnapshot;
  /** Releases the tab lease and timers without signalling anyone — sign-out, unmount. */
  dispose(): void;
}

export function createCallController(deps: CallControllerDeps): CallController {
  const everySecond = deps.setInterval ?? ((run: () => void, ms: number) => setInterval(run, ms));
  const stopInterval = deps.clearInterval ?? ((handle: unknown) => clearInterval(handle as number));

  let state = createCallState(deps.selfUserId);
  let localStream: MediaStream | null = null;
  let remoteStream: MediaStream | null = null;
  let soundBlocked = false;

  let peer: PeerConnectionLike | null = null;
  /** Bumped whenever the call is torn down or restarted, so a late promise cannot touch the next call. */
  let epoch = 0;
  let remoteDescriptionSet = false;
  let pendingIce: CallSignalDto[] = [];
  /** Offers/answers/candidates that arrived while the peer connection was still being built. */
  let beforePeer: CallSignalDto[] = [];
  let ticker: unknown = null;
  let leaseTimer: unknown = null;
  let closingTab = false;

  const publish = (): void => deps.onChange({ state, localStream, remoteStream, soundBlocked });

  const otherTabBusy = (): boolean => isHeldByOtherTab(parseLease(deps.lease.read()), deps.tabId, deps.now());

  const syncTicker = (): void => {
    const wanted = state.phase !== 'idle';
    if (wanted && ticker === null) ticker = everySecond(() => controller.tick(), 1000);
    if (!wanted && ticker !== null) {
      stopInterval(ticker);
      ticker = null;
    }
  };

  const writeLease = (): void =>
    deps.lease.write(JSON.stringify({ tabId: deps.tabId, callId: state.callId, renewedAtMs: deps.now() }));

  function dispatch(event: CallEvent): void {
    const step = callReducer(state, event);
    state = step.state;
    for (const effect of step.effects) perform(effect);
    syncTicker();
    publish();
  }

  function perform(effect: CallEffect): void {
    switch (effect.type) {
      case 'send':
        deps.send(intentFrame(effect.conversationId, effect.callId, effect.signal));
        return;
      case 'acquire-media':
        void acquireMedia(effect.video);
        return;
      case 'negotiate':
        void negotiate(effect.role);
        return;
      case 'pc-signal':
        void receive(effect.signal);
        return;
      case 'close-peer':
        teardown();
        return;
      case 'set-mic':
        for (const track of localStream?.getAudioTracks() ?? []) track.enabled = effect.enabled;
        return;
      case 'set-camera':
        for (const track of localStream?.getVideoTracks() ?? []) track.enabled = effect.enabled;
        return;
      case 'ring':
        ring(effect.mode);
        return;
      case 'lease':
        if (effect.action === 'acquire') acquireLease();
        else releaseLease();
        return;
      case 'log-call':
        void writeLog(effect);
        return;
    }
  }

  function ring(mode: 'incoming' | 'outgoing' | 'stop'): void {
    if (mode === 'stop') {
      deps.ringtone.stop();
      soundBlocked = false;
      return;
    }
    const mine = epoch;
    void deps.ringtone.start(mode).then((result) => {
      if (mine !== epoch) return;
      soundBlocked = result.blocked;
      publish();
    });
  }

  function acquireLease(): void {
    writeLease();
    leaseTimer ??= everySecondLease();
  }

  const everySecondLease = (): unknown => everySecond(writeLease, LEASE_RENEW_MS);

  function releaseLease(): void {
    if (leaseTimer !== null) {
      stopInterval(leaseTimer);
      leaseTimer = null;
    }
    // Only ever clear a lease this tab wrote: another tab may have taken over since.
    const held = parseLease(deps.lease.read());
    if (held?.tabId === deps.tabId) deps.lease.write(null);
  }

  async function acquireMedia(wantVideo: boolean): Promise<void> {
    const mine = epoch;
    const settle = (event: CallEvent): void => {
      if (mine === epoch) dispatch(event);
    };
    const discardIfStale = (stream: MediaStream): boolean => {
      if (mine === epoch) return false;
      for (const track of stream.getTracks()) track.stop();
      return true;
    };

    try {
      const stream = await deps.getUserMedia({ audio: true, video: wantVideo });
      if (discardIfStale(stream)) return;
      localStream = stream;
      settle({ type: 'media-ready', hasVideo: stream.getVideoTracks().length > 0, now: deps.now() });
      return;
    } catch (first) {
      if (mine !== epoch) return;
      // A video call with no (or a refused) camera is still a call: retry with the microphone alone.
      if (wantVideo) {
        try {
          const audioOnly = await deps.getUserMedia({ audio: true, video: false });
          if (discardIfStale(audioOnly)) return;
          localStream = audioOnly;
          settle({ type: 'media-ready', hasVideo: false, now: deps.now() });
          return;
        } catch (second) {
          settle({ type: 'media-failed', reason: classifyMediaError(second), now: deps.now() });
          return;
        }
      }
      settle({ type: 'media-failed', reason: classifyMediaError(first), now: deps.now() });
    }
  }

  async function negotiate(role: 'caller' | 'callee'): Promise<void> {
    const mine = epoch;
    let servers: readonly IceServerDto[];
    try {
      servers = await deps.loadIceServers();
    } catch {
      servers = FALLBACK_ICE_SERVERS;
    }
    if (mine !== epoch || localStream === null) return;

    const connection = deps.createPeerConnection({ iceServers: toRtcIceServers(servers) });
    peer = connection;
    remoteDescriptionSet = false;
    pendingIce = [];

    for (const track of localStream.getTracks()) connection.addTrack(track, localStream);

    connection.onicecandidate = (event) => {
      if (mine !== epoch || state.callId === null || state.conversationId === null) return;
      // `null` is the end-of-candidates marker; an empty candidate string says it on the wire.
      const candidate = candidateToDto(event.candidate ?? { candidate: '' });
      deps.send(intentFrame(state.conversationId, state.callId, { kind: 'ice', candidate }));
    };
    connection.ontrack = (event) => {
      if (mine !== epoch) return;
      remoteStream = event.streams[0] ?? remoteStream;
      publish();
    };
    const report = (): void => {
      if (mine !== epoch) return;
      const mapped = mapConnectionState(connection);
      if (mapped !== null) dispatch({ type: 'peer-state', state: mapped, now: deps.now() });
    };
    connection.onconnectionstatechange = report;
    connection.oniceconnectionstatechange = report;

    try {
      if (role === 'caller') {
        const offer = await connection.createOffer();
        await connection.setLocalDescription(offer);
        if (mine !== epoch) return;
        if (offer.sdp !== undefined && state.callId !== null && state.conversationId !== null) {
          deps.send(intentFrame(state.conversationId, state.callId, { kind: 'offer', sdp: offer.sdp }));
        }
      }
    } catch {
      if (mine === epoch) dispatch({ type: 'peer-state', state: 'failed', now: deps.now() });
      return;
    }

    const queued = beforePeer;
    beforePeer = [];
    for (const signal of queued) await receive(signal);
  }

  async function receive(signal: CallSignalDto): Promise<void> {
    const connection = peer;
    // Negotiation has not started on this side yet (the ICE-server request is in flight): hold it.
    if (connection === null) {
      beforePeer.push(signal);
      return;
    }
    const mine = epoch;
    try {
      if (signal.kind === 'offer' || signal.kind === 'answer') {
        const description: RTCSessionDescriptionInit = { type: signal.kind, sdp: signal.sdp };
        await connection.setRemoteDescription(description);
        if (mine !== epoch) return;
        remoteDescriptionSet = true;
        if (signal.kind === 'offer') {
          const answer = await connection.createAnswer();
          await connection.setLocalDescription(answer);
          if (mine !== epoch) return;
          if (answer.sdp !== undefined && state.callId !== null && state.conversationId !== null) {
            deps.send(intentFrame(state.conversationId, state.callId, { kind: 'answer', sdp: answer.sdp }));
          }
        }
        const held = pendingIce;
        pendingIce = [];
        for (const candidate of held) await receive(candidate);
        return;
      }
      if (signal.kind === 'ice') {
        // A candidate before the remote description cannot be applied: keep it until it can.
        if (!remoteDescriptionSet) {
          pendingIce.push(signal);
          return;
        }
        await connection.addIceCandidate(signal.candidate);
      }
    } catch {
      // A bad candidate or a stale answer must not end a call that is otherwise fine; a call that
      // cannot negotiate at all fails through the connection state and the connect timeout.
    }
  }

  function teardown(): void {
    epoch += 1;
    if (peer !== null) {
      peer.onicecandidate = null;
      peer.ontrack = null;
      peer.onconnectionstatechange = null;
      peer.oniceconnectionstatechange = null;
      peer.close();
      peer = null;
    }
    for (const track of localStream?.getTracks() ?? []) track.stop();
    localStream = null;
    remoteStream = null;
    remoteDescriptionSet = false;
    pendingIce = [];
    beforePeer = [];
    soundBlocked = false;
  }

  async function writeLog(effect: Extract<CallEffect, { type: 'log-call' }>): Promise<void> {
    const request: CallLogRequestDto = {
      conversationId: effect.conversationId,
      callId: effect.callId,
      media: effect.media,
      outcome: effect.outcome,
      durationSec: effect.durationSec,
    };
    const options = closingTab ? { keepalive: true } : undefined;
    try {
      await deps.logCall(request, options);
    } catch {
      // One more try: the log is idempotent on `callId`, so a retry can never write it twice.
      try {
        await deps.logCall(request, options);
      } catch {
        // Lost. The call still happened; only its line in the thread is missing.
      }
    }
  }

  const controller: CallController = {
    start: (conversationId, peerUserId, media) =>
      dispatch({
        type: 'start',
        callId: deps.newCallId(),
        conversationId,
        peerUserId,
        media,
        now: deps.now(),
        otherTabBusy: otherTabBusy(),
      }),
    accept: () => dispatch({ type: 'accept', now: deps.now() }),
    decline: () => dispatch({ type: 'decline', now: deps.now() }),
    hangup: () => dispatch({ type: 'hangup', now: deps.now() }),
    toggleMic: () => dispatch({ type: 'toggle-mic' }),
    toggleCamera: () => dispatch({ type: 'toggle-camera' }),
    dismiss: () => dispatch({ type: 'dismiss' }),
    handleFrame: (frame) => dispatch(frameToEvent(frame, deps.now(), otherTabBusy())),
    retryRing() {
      if (state.phase === 'incoming' && !state.accepting) ring('incoming');
      else if (state.phase === 'outgoing' && state.inviteSent) ring('outgoing');
    },
    closing() {
      if (!isCallLive(state)) return;
      closingTab = true;
      dispatch({ type: 'hangup', now: deps.now() });
      closingTab = false;
    },
    tick: () => dispatch({ type: 'tick', now: deps.now() }),
    snapshot: () => ({ state, localStream, remoteStream, soundBlocked }),
    dispose() {
      teardown();
      deps.ringtone.stop();
      releaseLease();
      if (ticker !== null) {
        stopInterval(ticker);
        ticker = null;
      }
      state = createCallState(deps.selfUserId);
      publish();
    },
  };
  return controller;
}

/** The peer connection's own two state fields, as the one thing the machine understands. */
function mapConnectionState(connection: PeerConnectionLike): 'connected' | 'disconnected' | 'failed' | null {
  if (connection.connectionState === 'failed' || connection.iceConnectionState === 'failed') return 'failed';
  if (connection.connectionState === 'disconnected' || connection.iceConnectionState === 'disconnected') {
    return 'disconnected';
  }
  if (
    connection.connectionState === 'connected' ||
    connection.iceConnectionState === 'connected' ||
    connection.iceConnectionState === 'completed'
  ) {
    return 'connected';
  }
  return null;
}
