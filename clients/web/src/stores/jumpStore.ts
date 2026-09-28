import { create } from 'zustand';

/**
 * "Show me message `seq`" — the one thing search-in-conversation (release #11
 * C4) hands to the thread. Only a **target**, never messages: the thread
 * reaches it through `messagesStore` and `model.merge`, the one message list
 * there is (ADR-007 §2). `nonce` makes selecting the same result twice a
 * second jump rather than a no-op.
 */
export interface JumpTarget {
  readonly conversationId: string;
  readonly seq: number;
  readonly nonce: number;
}

interface JumpStore {
  readonly target: JumpTarget | null;
  request(conversationId: string, seq: number): void;
  /** Clears the target, but only if it is still `nonce` — a newer request survives. */
  settle(nonce: number): void;
}

let counter = 0;

export const useJumpStore = create<JumpStore>((set, get) => ({
  target: null,
  request: (conversationId, seq) => {
    counter += 1;
    set({ target: { conversationId, seq, nonce: counter } });
  },
  settle: (nonce) => {
    if (get().target?.nonce === nonce) set({ target: null });
  },
}));
