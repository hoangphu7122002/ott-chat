import type { IceServerDto } from '@chat/contract/api/call';
import type { CallFrame, CallIntentFrame } from '@chat/contract/api/socket';
import { createCallController } from './call-controller';
import type { CallController, CallSnapshot, LeaseStore, Ringtone } from './call-controller';
import type { IceCandidateLike, MediaConstraints, PeerConnectionLike } from './rtc';

/**
 * Test support, not shipped behaviour: a fake `RTCPeerConnection`, fake media and
 * an in-memory socket, so `call-controller.test.ts` can run a whole call between
 * two controllers with no browser. The fake records what the controller does to
 * it and exposes `emitCandidate` / `setState` so a test plays the network's part.
 *
 * What it cannot prove — real ICE, real codecs, a real NAT — is exactly what
 * `docs/ops/calls.md` lists as unverified.
 */

export class FakePeerConnection implements PeerConnectionLike {
  onicecandidate: PeerConnectionLike['onicecandidate'] = null;
  ontrack: PeerConnectionLike['ontrack'] = null;
  onconnectionstatechange: (() => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;
  connectionState = 'new';
  iceConnectionState = 'new';

  readonly tracks: MediaStreamTrack[] = [];
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  readonly addedCandidates: RTCIceCandidateInit[] = [];
  closed = false;

  constructor(
    readonly label: string,
    readonly config: { readonly iceServers: RTCIceServer[] },
  ) {}

  addTrack(track: MediaStreamTrack): void {
    this.tracks.push(track);
  }
  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'offer', sdp: `offer-from-${this.label}` };
  }
  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'answer', sdp: `answer-from-${this.label}` };
  }
  async setLocalDescription(description: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = description;
  }
  async setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = description;
  }
  /** The real one rejects a candidate that arrives before a remote description; so does this. */
  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (this.remoteDescription === null) throw domError('InvalidStateError');
    this.addedCandidates.push(candidate);
  }
  close(): void {
    this.closed = true;
  }

  // ── what the network does, played by the test ──
  emitCandidate(candidate: IceCandidateLike | null): void {
    this.onicecandidate?.({ candidate });
  }
  setState(state: 'connected' | 'disconnected' | 'failed'): void {
    this.connectionState = state;
    this.iceConnectionState = state;
    this.onconnectionstatechange?.();
  }
  emitRemoteStream(stream: MediaStream): void {
    this.ontrack?.({ streams: [stream] });
  }
}

export interface FakeTrack {
  readonly kind: 'audio' | 'video';
  enabled: boolean;
  stopped: boolean;
  stop(): void;
}

export interface FakeMedia {
  readonly stream: MediaStream;
  readonly tracks: FakeTrack[];
}

/** One place that builds a `MediaStream`-shaped object; the cast is here and only here. */
export function fakeMedia(constraints: MediaConstraints): FakeMedia {
  const tracks: FakeTrack[] = [makeTrack('audio'), ...(constraints.video ? [makeTrack('video')] : [])];
  const stream = {
    getTracks: () => tracks,
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
    getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
  } as unknown as MediaStream;
  return { stream, tracks };
}

function makeTrack(kind: 'audio' | 'video'): FakeTrack {
  const track: FakeTrack = {
    kind,
    enabled: true,
    stopped: false,
    stop() {
      track.stopped = true;
    },
  };
  return track;
}

export function domError(name: string): Error {
  const error = new Error(name);
  error.name = name;
  return error;
}

export class FakeRingtone implements Ringtone {
  readonly events: string[] = [];
  blocked = false;
  async start(mode: 'incoming' | 'outgoing') {
    this.events.push(`start:${mode}`);
    return { blocked: this.blocked };
  }
  stop(): void {
    this.events.push('stop');
  }
}

export function memoryLease(): LeaseStore & { value: string | null } {
  const store = {
    value: null as string | null,
    read: () => store.value,
    write: (value: string | null) => {
      store.value = value;
    },
  };
  return store;
}

export interface FakeTab {
  readonly controller: CallController;
  readonly userId: string;
  readonly ringtone: FakeRingtone;
  readonly peers: FakePeerConnection[];
  readonly media: FakeMedia[];
  readonly logged: { request: unknown; keepalive: boolean }[];
  readonly snapshots: CallSnapshot[];
  /** Make the next `getUserMedia` fail (once) with this error name. */
  failMedia(name: string, whenVideo?: boolean): void;
  /** Hold the next `getUserMedia` until `release()` — the permission prompt, open. */
  holdMedia(): { release(): void };
  /** Hold the ICE-server request — the window in which an offer can arrive before the peer connection exists. */
  holdIceServers(): { release(): void };
  readonly sent: CallIntentFrame[];
}

export interface FakeNetwork {
  tab(userId: string, options?: { lease?: LeaseStore; iceServers?: readonly IceServerDto[] }): FakeTab;
  /** Delivers queued frames, and everything they cause, until nothing is left in flight. */
  settle(): Promise<void>;
  /** Drop queued frames instead of delivering them. */
  readonly dropped: CallIntentFrame[];
}

/**
 * Tabs wired to each other through an in-memory "server" that does what the real
 * relay does for a direct conversation: stamp the sender and hand the frame to
 * **every other tab of the other user**, plus the answerer's own other tabs for
 * `accept`/`decline`.
 */
export function createFakeNetwork(users: readonly [string, string], now: () => number): FakeNetwork {
  const tabs: { userId: string; controller: CallController; tab: FakeTab }[] = [];
  const queue: { from: string; fromTab: CallController; frame: CallIntentFrame }[] = [];
  const dropped: CallIntentFrame[] = [];
  let ids = 0;

  /** The server's `CallAnswerClaims`: the first connection to answer a call is its only answerer (BUG-008). */
  const answerers = new Map<string, CallController>();

  const route = ({ from, fromTab, frame }: (typeof queue)[number]): void => {
    if (frame.signal.kind === 'unavailable' || frame.signal.kind === 'answered') return;
    const out: CallFrame = { ...frame, fromUserId: from };
    const answering = frame.signal.kind === 'accept' || frame.signal.kind === 'decline';
    if (answering) {
      const key = `${frame.conversationId}|${frame.callId}`;
      const winner = answerers.get(key) ?? fromTab;
      answerers.set(key, winner);
      if (winner !== fromTab) {
        // Told alone; the caller and the winner never hear of the second answer.
        fromTab.handleFrame({ ...out, signal: { kind: 'answered' } });
        return;
      }
    }
    for (const target of tabs) {
      const isPeer = target.userId !== from && users.includes(target.userId);
      const isMyOtherTab = answering && target.userId === from && target.controller !== fromTab;
      if (isPeer || isMyOtherTab) target.controller.handleFrame(out);
    }
  };

  const settle = async (): Promise<void> => {
    for (let round = 0; round < 50; round += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const batch = queue.splice(0, queue.length);
      if (batch.length === 0 && round > 2) return;
      for (const item of batch) route(item);
    }
  };

  return {
    dropped,
    settle,
    tab(userId, options = {}) {
      const ringtone = new FakeRingtone();
      const peers: FakePeerConnection[] = [];
      const media: FakeMedia[] = [];
      const logged: FakeTab['logged'] = [];
      const snapshots: CallSnapshot[] = [];
      const sent: CallIntentFrame[] = [];
      const lease = options.lease ?? memoryLease();
      let nextMediaFailure: { name: string; whenVideo: boolean | undefined } | null = null;
      let held: Promise<void> | null = null;
      let heldIce: Promise<void> | null = null;
      const tabNumber = (ids += 1);

      // `send` needs the controller that is being built, so it reads it through this holder.
      const self: { controller?: CallController } = {};
      const controller: CallController = createCallController({
        selfUserId: userId,
        tabId: `tab-${tabNumber}`,
        now,
        newCallId: () => `call-${tabNumber}-${ids}`,
        send: (frame) => {
          sent.push(frame);
          if (self.controller !== undefined) queue.push({ from: userId, fromTab: self.controller, frame });
        },
        loadIceServers: async () => {
          if (heldIce !== null) await heldIce;
          return options.iceServers ?? [{ urls: ['stun:stun.test'] }];
        },
        logCall: async (request, callOptions) => {
          logged.push({ request, keepalive: callOptions?.keepalive === true });
        },
        createPeerConnection: (config) => {
          const pc = new FakePeerConnection(`${userId}-${tabNumber}`, config);
          peers.push(pc);
          return pc;
        },
        getUserMedia: async (constraints) => {
          if (held !== null) await held;
          if (
            nextMediaFailure !== null &&
            (nextMediaFailure.whenVideo ?? constraints.video) === constraints.video
          ) {
            const failure = nextMediaFailure;
            nextMediaFailure = null;
            throw domError(failure.name);
          }
          const made = fakeMedia(constraints);
          media.push(made);
          return made.stream;
        },
        lease,
        ringtone,
        onChange: (snapshot) => snapshots.push(snapshot),
        setInterval: () => 0,
        clearInterval: () => undefined,
      });

      const tab: FakeTab = {
        controller,
        userId,
        ringtone,
        peers,
        media,
        logged,
        snapshots,
        sent,
        failMedia: (name, whenVideo) => {
          nextMediaFailure = { name, whenVideo };
        },
        holdIceServers: () => {
          let release = (): void => undefined;
          heldIce = new Promise<void>((resolve) => {
            release = () => {
              heldIce = null;
              resolve();
            };
          });
          return { release };
        },
        holdMedia: () => {
          let release = (): void => undefined;
          held = new Promise<void>((resolve) => {
            release = () => {
              held = null;
              resolve();
            };
          });
          return { release };
        },
      };
      self.controller = controller;
      tabs.push({ userId, controller, tab });
      return tab;
    },
  };
}
