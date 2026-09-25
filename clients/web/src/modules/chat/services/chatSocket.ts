import type { SocketFrame } from '@chat/contract/api/socket';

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
  close(): void;
}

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
}

/** 0.5s, 1s, 2s, 4s, ... capped at 30s — enough spread that a dropped socket does not hammer the endpoint. */
export function backoffDelayMs(attempt: number): number {
  return Math.min(30_000, 500 * 2 ** attempt);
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
  let attempt = 0;
  let hasConnectedBefore = false;
  let stopped = true;
  let opening = false;
  let cancelPendingReconnect: CancelReconnect | null = null;

  function open(): void {
    opening = true;
    void deps.getAccessToken().then((token) => {
      opening = false;
      if (stopped) return; // disconnect() ran while the token lookup was in flight

      // A browser WebSocket cannot set an Authorization header, so the token
      // travels as a query parameter instead (D-110) — the one place this
      // system deviates from "the token is in the Authorization header".
      const url = `${deps.wsUrl}?token=${encodeURIComponent(token ?? '')}`;
      const ws = createSocket(url);
      socket = ws;

      ws.onopen = () => {
        attempt = 0;
        if (hasConnectedBefore) deps.onReconnect();
        hasConnectedBefore = true;
      };

      ws.onmessage = (event) => {
        deps.onFrame(JSON.parse(event.data) as SocketFrame);
      };

      ws.onclose = () => {
        socket = null;
        if (stopped) return;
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
      cancelPendingReconnect?.();
      cancelPendingReconnect = null;
      opening = false;
      hasConnectedBefore = false;
      attempt = 0;
      socket?.close();
      socket = null;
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
export function resolveWsUrl(configuredUrl: string | undefined, origin: Origin): string {
  const value = configuredUrl && configuredUrl.length > 0 ? configuredUrl : '/ws';
  if (/^wss?:\/\//i.test(value)) return value;

  const scheme = origin.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${origin.host}${value}`;
}
