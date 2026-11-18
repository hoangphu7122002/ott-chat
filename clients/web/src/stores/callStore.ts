import { create } from 'zustand';
import { createCallState } from '@web/modules/calls/model/call-machine';
import type { CallSnapshot } from '@web/modules/calls/services/call-controller';

/**
 * Where the call controller pushes its snapshot, so the call screens read it
 * without importing the controller (ADR-007: pushed data is Zustand's). The
 * decision is `callReducer` and the work is the controller's — this store only
 * holds the latest result, the same split as `connectionStore` and its reducer.
 *
 * Never persisted: a call is the one piece of state that must not survive a
 * reload — a restored "connected" screen would be a lie.
 */
interface CallStore {
  readonly snapshot: CallSnapshot;
  publish(snapshot: CallSnapshot): void;
}

const IDLE: CallSnapshot = {
  state: createCallState(''),
  localStream: null,
  remoteStream: null,
  soundBlocked: false,
};

export const useCallStore = create<CallStore>((set) => ({
  snapshot: IDLE,
  publish: (snapshot) => set({ snapshot }),
}));
