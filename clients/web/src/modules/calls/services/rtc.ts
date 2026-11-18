/**
 * The slice of WebRTC and media capture the call controller uses — interfaces,
 * not the DOM globals, so a test hands it a fake instead of needing a browser
 * (`@ott/web` has no jsdom; same reason `chatSocket.ts` has `WebSocketLike`).
 * The real `RTCPeerConnection` and `MediaStream` satisfy these structurally, so
 * no cast stands between the two.
 */

export interface IceCandidateLike {
  readonly candidate?: string | undefined;
  readonly sdpMid?: string | null | undefined;
  readonly sdpMLineIndex?: number | null | undefined;
  readonly usernameFragment?: string | null | undefined;
}

/**
 * Media streams and tracks are the DOM's own types: the screen attaches them to
 * `<video srcObject>`, which accepts nothing else, so an interface in between
 * would only move a cast from here to there. Tests build theirs in one place
 * (`fake-rtc.ts`).
 */
export interface PeerConnectionLike {
  onicecandidate: ((event: { readonly candidate: IceCandidateLike | null }) => void) | null;
  ontrack: ((event: { readonly streams: readonly MediaStream[] }) => void) | null;
  onconnectionstatechange: (() => void) | null;
  oniceconnectionstatechange: (() => void) | null;
  readonly connectionState: string;
  readonly iceConnectionState: string;
  addTrack(track: MediaStreamTrack, stream: MediaStream): unknown;
  createOffer(): Promise<RTCSessionDescriptionInit>;
  createAnswer(): Promise<RTCSessionDescriptionInit>;
  setLocalDescription(description: RTCSessionDescriptionInit): Promise<void>;
  setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void>;
  addIceCandidate(candidate: RTCIceCandidateInit): Promise<void>;
  close(): void;
}

export interface MediaConstraints {
  readonly audio: true;
  readonly video: boolean;
}

/** What `getUserMedia` failed with, reduced to the three answers the call screen distinguishes. */
export function classifyMediaError(error: unknown): 'denied' | 'missing' | 'failed' {
  const name = typeof error === 'object' && error !== null ? (error as { name?: unknown }).name : undefined;
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return 'denied';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return 'missing';
  }
  return 'failed';
}

/**
 * The browser's own `RTCPeerConnection`, as the controller's dependency. An adapter
 * rather than the object itself: the DOM types its event handlers with the DOM's
 * event classes, which a fake cannot reasonably build, so the controller's handlers
 * take only the fields it reads and this forwards them.
 */
export const createBrowserPeerConnection = (config: {
  readonly iceServers: RTCIceServer[];
}): PeerConnectionLike => {
  const pc = new RTCPeerConnection(config);
  const adapter: PeerConnectionLike = {
    onicecandidate: null,
    ontrack: null,
    onconnectionstatechange: null,
    oniceconnectionstatechange: null,
    get connectionState() {
      return pc.connectionState;
    },
    get iceConnectionState() {
      return pc.iceConnectionState;
    },
    addTrack: (track, stream) => pc.addTrack(track, stream),
    createOffer: () => pc.createOffer(),
    createAnswer: () => pc.createAnswer(),
    setLocalDescription: (description) => pc.setLocalDescription(description),
    setRemoteDescription: (description) => pc.setRemoteDescription(description),
    addIceCandidate: (candidate) => pc.addIceCandidate(candidate),
    close: () => pc.close(),
  };
  pc.onicecandidate = (event) => adapter.onicecandidate?.({ candidate: event.candidate });
  pc.ontrack = (event) => adapter.ontrack?.({ streams: event.streams });
  pc.onconnectionstatechange = () => adapter.onconnectionstatechange?.();
  pc.oniceconnectionstatechange = () => adapter.oniceconnectionstatechange?.();
  return adapter;
};

export const getBrowserUserMedia = (constraints: MediaConstraints): Promise<MediaStream> =>
  navigator.mediaDevices.getUserMedia(constraints);
