import { create } from 'zustand';
import type { SentMessage } from '@web/modules/chat/model/types';

/**
 * What the message actions (copy, forward, pin — D-144) need to share between
 * the popover that starts them and the screens that finish them.
 *
 * - `forwarding` is the message the forward picker is open for. The popover
 *   that starts a forward closes the moment it is clicked, so the dialog cannot
 *   live inside it; one dialog is mounted by the thread and reads this.
 * - `pinnedByConversation` is the id of the message each thread currently shows
 *   pinned, written by the one hook that fetches it (`usePinnedMessage`) and
 *   read by every message's popover, so each can say Pin or Unpin without a
 *   request of its own — N messages must not mean N reads.
 *
 * Neither is server state worth persisting: both are re-derived on open.
 */
interface MessageActionsStore {
  readonly forwarding: SentMessage | null;
  readonly pinnedByConversation: Readonly<Record<string, string | null>>;
  openForward(message: SentMessage): void;
  closeForward(): void;
  setPinned(conversationId: string, messageId: string | null): void;
  /** Sign-out: the next user must not inherit this one's open dialog or pins (D-119). */
  reset(): void;
}

export const useMessageActionsStore = create<MessageActionsStore>((set, get) => ({
  forwarding: null,
  pinnedByConversation: {},
  openForward: (message) => {
    set({ forwarding: message });
  },
  closeForward: () => {
    set({ forwarding: null });
  },
  setPinned: (conversationId, messageId) => {
    if (get().pinnedByConversation[conversationId] === messageId) return;
    set({ pinnedByConversation: { ...get().pinnedByConversation, [conversationId]: messageId } });
  },
  reset: () => {
    set({ forwarding: null, pinnedByConversation: {} });
  },
}));
