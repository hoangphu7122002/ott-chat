/**
 * What the shell's connection banner says, decided as a pure function.
 *
 * Two independent sources can each say "you are not connected": the browser
 * (`navigator.onLine` and its `online`/`offline` events — the network card is
 * down) and the chat socket (the browser can be online while the server is
 * unreachable, or the socket can still look open for a while after the cable is
 * pulled). Neither is enough alone, so the banner is their combination, and the
 * combination is the part worth a unit test rather than a component test.
 *
 * ## The rule
 *
 * `down = !online || (hadOpen && !socketOpen)`
 *
 * - **A socket that never opened is not "down".** In a session where the socket
 *   has not connected yet (still connecting, or an environment with no socket)
 *   the banner stays quiet: the screens already say their own request failed,
 *   and a permanent "connection lost" on a dev stack with no socket would be a
 *   lie about a connection that never existed.
 * - **`phase` is a small machine over `down`**: `hidden` → `offline` the moment
 *   it goes down; `offline` → `restored` when it comes back; `restored` → `hidden`
 *   after a short while (`restored-expired`, fired by a timer the hook owns —
 *   this module has no clock). Going down again during `restored` goes straight
 *   back to `offline`.
 * - **`socket-stopped`** is the socket being closed on purpose (sign-out,
 *   unmount). It is not a connection coming back, so it never produces
 *   `restored`.
 */
export type ConnectionPhase = 'hidden' | 'offline' | 'restored';

export interface ConnectionState {
  /** `navigator.onLine`, as last reported. */
  readonly online: boolean;
  /** The chat socket is open right now. */
  readonly socketOpen: boolean;
  /** The chat socket has been open at least once this session. */
  readonly hadOpen: boolean;
  readonly phase: ConnectionPhase;
}

export type ConnectionEvent =
  | { readonly type: 'browser-online' }
  | { readonly type: 'browser-offline' }
  | { readonly type: 'socket-open' }
  | { readonly type: 'socket-closed' }
  | { readonly type: 'socket-stopped' }
  | { readonly type: 'restored-expired' };

/** How long "Reconnected" stays on screen. Long enough to read, short enough not to nag. */
export const RESTORED_VISIBLE_MS = 2500;

export function initialConnectionState(online: boolean): ConnectionState {
  const base = { online, socketOpen: false, hadOpen: false };
  return { ...base, phase: isDown(base) ? 'offline' : 'hidden' };
}

function isDown(state: Pick<ConnectionState, 'online' | 'socketOpen' | 'hadOpen'>): boolean {
  return !state.online || (state.hadOpen && !state.socketOpen);
}

export function connectionReducer(state: ConnectionState, event: ConnectionEvent): ConnectionState {
  if (event.type === 'restored-expired') {
    return state.phase === 'restored' ? { ...state, phase: 'hidden' } : state;
  }

  let facts: Pick<ConnectionState, 'online' | 'socketOpen' | 'hadOpen'>;
  switch (event.type) {
    case 'browser-online':
      facts = { ...state, online: true };
      break;
    case 'browser-offline':
      facts = { ...state, online: false };
      break;
    case 'socket-open':
      facts = { ...state, socketOpen: true, hadOpen: true };
      break;
    case 'socket-closed':
      facts = { ...state, socketOpen: false };
      break;
    case 'socket-stopped':
      facts = { ...state, socketOpen: false, hadOpen: false };
      break;
  }

  if (isDown(facts)) return { ...facts, phase: 'offline' };

  // Not down. Coming back from `offline` is "restored" — unless the socket was
  // stopped on purpose, which is not a reconnection.
  if (state.phase === 'offline') {
    return { ...facts, phase: event.type === 'socket-stopped' ? 'hidden' : 'restored' };
  }
  return { ...facts, phase: state.phase };
}
