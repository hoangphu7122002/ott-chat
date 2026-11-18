import { create } from 'zustand';
import { connectionReducer, initialConnectionState } from '@web/shared/layouts/connection';
import type { ConnectionEvent, ConnectionState } from '@web/shared/layouts/connection';

/**
 * Where the socket's open/close is pushed to, so the shell can read it without
 * importing anything from `chat` (the socket hook dispatches; the banner reads).
 * The decision itself is `connectionReducer` — this store only holds its result,
 * the same split as `messagesStore` and `merge`.
 */
interface ConnectionStore {
  readonly connection: ConnectionState;
  dispatch(event: ConnectionEvent): void;
}

/** `navigator.onLine` is `undefined` in a non-browser runtime (tests); only an explicit `false` is offline. */
function browserIsOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

export const useConnectionStore = create<ConnectionStore>((set) => ({
  connection: initialConnectionState(browserIsOnline()),
  dispatch: (event) => {
    set((state) => ({ connection: connectionReducer(state.connection, event) }));
  },
}));
