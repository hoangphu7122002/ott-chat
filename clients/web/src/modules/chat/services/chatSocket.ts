import type { ClientFrame, SocketFrame } from '@chat/contract/api/socket';

/**
 * The subset of the browser `WebSocket` this client actually uses — an
 * interface, not the global, so a test can hand it a fake instead of needing
 * a real socket (`@ott/web` has no jsdom; see `chatSocket.test.ts`).
 */
export interface WebSocketLike {
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onerror: (() => void) | null;
  send(data: string): void;
  close(): void;
}

export type SocketStatus = 'open' | 'closed' | 'stopped';

/** Cancels a scheduled reconnect — the return value of `scheduleReconnect`. */
export type CancelReconnect = () => void;

export interface ChatSocketDeps {
  /** Already an absolute `ws:`/`wss:` URL — see `resolveWsUrl`. */
  readonly wsUrl: string;
  /** D-97: the token is read through `TokenStorage`, never `localStorage` directly. */
  getAccessToken(): Promise<string | null>;
  /** A `message` frame arrived — always the same `MessageDto` the HTTP route returns (T0). */
  onFrame(frame: SocketFrame): void;
  /**
   * Called once the socket opens again after having been open before — never
   * on the very first connect of a session. FR-3.6: the socket is a delivery
   * optimisation, not the system of record, so whatever might have been
   * missed while it was down must come from the history endpoint, not be
   * assumed lost or assumed delivered.
   */
  onReconnect(): void;
  /**
   * The connection's own state, for the shell's offline banner: `open` each time
   * the socket opens (first connect included), `closed` when it drops without
   * having been asked to (a reconnect is already scheduled), `stopped` on
   * `disconnect()`. Never carries data — what a frame means is `onFrame`'s job.
   */
  onStatus?(status: SocketStatus): void;
  /** Overridable so a test never opens a real socket. Defaults to the global `WebSocket`. */
  createSocket?(url: string): WebSocketLike;
  /** Overridable so a test never waits on a real timer. Defaults to `setTimeout`/`clearTimeout`. */
  scheduleReconnect?(delayMs: number, run: () => void): CancelReconnect;
  /** Overridable for tests that want to assert on a specific delay without exponential math. */
  backoffMs?(attempt: number): number;
}

export interface ChatSocket {
  /** Idempotent — a second call while already connected or connecting does nothing. */
  connect(): void;
  /** Idempotent, and stops any pending reconnect. Safe to call whether or not a connect ever happened. */
  disconnect(): void;
  /**
   * Serialises `frame` and writes it to the live socket — release #7's T6
   * (typing, D-11: "directly over the socket, never through SNS") is the
   * first caller. A no-op when nothing is connected: unlike a message send
   * (`chatService`/HTTP, retried by hand on failure, FR-3.8), a frame sent
   * this way is cheap and disposable, and silently dropping one is the
   * correct behaviour rather than queuing or throwing.
   */
  send(frame: SocketFrame | ClientFrame): void;
}

const BACKOFF_BASE_MS = 500;
const BACKOFF_CAP_MS = 30_000;
/** Full jitter can draw ~0; a floor keeps a flapping server from being hot-looped. */
const BACKOFF_FLOOR_MS = 250;

/**
 * Full jitter (AWS Architecture Blog, "Exponential Backoff And Jitter"): wait a
 * uniform random time in `[0, min(30s, 500ms * 2^attempt)]`, never under 250 ms.
 * Without jitter every client dropped by one server restart reconnects in the
 * same instants and hits it together. `random` is injected so the function is
 * pure and testable; it must return a value in `[0, 1)`.
 */
export function backoffDelayMs(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** attempt);
  return Math.max(BACKOFF_FLOOR_MS, Math.floor(random() * ceiling));
}

function defaultScheduleReconnect(delayMs: number, run: () => void): CancelReconnect {
  const handle = setTimeout(run, delayMs);
  return () => clearTimeout(handle);
}

/**
 * The socket client (release #4, D-110). One connection per signed-in
 * session (see `useChatSocket`) — reconnects itself with backoff rather than
 * leaving a dropped connection dead, because a socket that drops and never
 * comes back is, from the user's side, an app that stopped working.
 *
 * Deliberately dumb about what a frame *means*: it only parses the envelope
 * and hands it to `onFrame`. Deciding what a message does to the message list
 * is `model/merge`'s job, not this module's (ADR-007 §5, D-107).
 */
export function createChatSocket(deps: ChatSocketDeps): ChatSocket {
  const createSocket = deps.createSocket ?? ((url: string) => new WebSocket(url) as unknown as WebSocketLike);
  const scheduleReconnect = deps.scheduleReconnect ?? defaultScheduleReconnect;
  const backoff = deps.backoffMs ?? backoffDelayMs;

  let socket: WebSocketLike | null = null;
  // A browser WebSocket throws on `send()` until `onopen` has fired ("Still in
  // CONNECTING state") — and `socket` is assigned the moment it is created, so
  // "a socket exists" is not "a socket can be written to". Typing (T6) sends on
  // the first keystroke after load, which is exactly that window.
  let isOpen = false;
  let attempt = 0;
  let hasConnectedBefore = false;
  let stopped = true;
  let cancelPendingReconnect: CancelReconnect | null = null;

  // `getAccessToken()` is always at least one microtask away from resolving
  // (`LocalStorageTokenStorage.get()` wraps a synchronous read in
  // `Promise.resolve`), which leaves a window for `disconnect()` then
  // `connect()` to both run before a stale `open()` call's lookup settles —
  // React StrictMode's synchronous mount→cleanup→mount does exactly that on
  // every dev render. Checking `stopped` alone in the `.then` is not enough:
  // the second `connect()` has already flipped it back to `false` by the
  // time the *first* `open()`'s lookup resolves, so it would go on to open a
  // second, un-closeable socket. `generation` is bumped by every
  // `disconnect()`, and each `open()` call is stamped with the generation it
  // was started in — a lookup that resolves under a later generation than
  // its own is stale and aborts instead.
  let generation = 0;

  function open(): void {
    const startedInGeneration = generation;
    void deps.getAccessToken().then((token) => {
      if (generation !== startedInGeneration) return; // superseded by a disconnect() since this attempt started

      // A browser WebSocket cannot set an Authorization header, so the token
      // travels as a query parameter instead (D-110) — the one place this
      // system deviates from "the token is in the Authorization header".
      const url = `${deps.wsUrl}?token=${encodeURIComponent(token ?? '')}`;
      const ws = createSocket(url);
      socket = ws;
      isOpen = false;

      ws.onopen = () => {
        if (socket !== ws) return;
        isOpen = true;
        attempt = 0;
        deps.onStatus?.('open');
        if (hasConnectedBefore) deps.onReconnect();
        hasConnectedBefore = true;
      };

      ws.onmessage = (event) => {
        deps.onFrame(JSON.parse(event.data) as SocketFrame);
      };

      ws.onclose = () => {
        if (socket !== ws) return;
        socket = null;
        isOpen = false;
        if (stopped) return;
        deps.onStatus?.('closed');
        const delay = backoff(attempt);
        attempt += 1;
        cancelPendingReconnect = scheduleReconnect(delay, open);
      };

      // A transport error is followed by a close event on every runtime this
      // app targets; closing explicitly here just makes that the one path
      // `onclose` (and so reconnect-with-backoff) has to handle.
      ws.onerror = () => ws.close();
    });
  }

  return {
    connect() {
      if (!stopped) return; // already connected, connecting, or waiting to reconnect
      stopped = false;
      open();
    },

    disconnect() {
      stopped = true;
      generation += 1; // invalidate any open() call still waiting on getAccessToken()
      cancelPendingReconnect?.();
      cancelPendingReconnect = null;
      hasConnectedBefore = false;
      attempt = 0;
      socket?.close();
      socket = null;
      isOpen = false;
      deps.onStatus?.('stopped');
    },

    send(frame) {
      if (!isOpen) return;
      socket?.send(JSON.stringify(frame));
    },
  };
}

export interface Origin {
  readonly protocol: string;
  readonly host: string;
}

/**
 * Turns the configured `wsUrl` into an absolute `ws:`/`wss:` URL. Mirrors
 * `apiBaseUrl`'s relative default (D-96) — same-origin, no CORS — but a
 * relative path is not enough here: unlike axios's `baseURL`, a browser
 * `WebSocket` rejects a URL whose scheme is not `ws`/`wss`, so the current
 * page's origin has to be spliced in by hand. An already-absolute override
 * (`VITE_WS_URL`, the packaged desktop build — same reasoning as
 * `VITE_API_BASE_URL`) passes through unchanged.
 */
export function resolveWsUrl(
  configuredUrl: string | undefined,
  origin: Origin,
  nativeApiBaseUrl?: string,
): string {
  const value = configuredUrl && configuredUrl.length > 0 ? configuredUrl : '/ws';
  if (/^wss?:\/\//i.test(value)) return value;

  // K2: a Capacitor shell's own origin is `https://localhost`, which hosts no
  // socket, so a relative path must resolve against the API's origin instead.
  // Passed only on a native shell: on the web the page's origin stays the answer.
  const apiOrigin = nativeApiBaseUrl === undefined ? null : absoluteOrigin(nativeApiBaseUrl);
  if (apiOrigin !== null) {
    return `${apiOrigin.protocol === 'https:' ? 'wss:' : 'ws:'}//${apiOrigin.host}${value}`;
  }

  const scheme = origin.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${origin.host}${value}`;
}

/** The origin of an absolute `http(s)` URL, or `null` for a relative or unparseable one. */
function absoluteOrigin(url: string): Origin | null {
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const { protocol, host } = new URL(url);
    return { protocol, host };
  } catch {
    return null;
  }
}
