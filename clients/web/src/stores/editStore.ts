import { create } from 'zustand';

/**
 * "I am editing message `messageId`" — the composer's edit pointer (FR-5.12).
 * One per conversation, like `replyStore`, so switching threads and coming back
 * leaves the composer the way it was; never persisted, a reload starts clean.
 *
 * Only an **id**: the composer reads the message from `messagesStore` when it
 * opens, so there is no second copy of the text that could disagree with the
 * thread. A message that is retracted, or that the window closes on, while the
 * composer is open is the server's refusal to report, not this store's to track.
 */
interface EditStore {
  readonly editingByConversation: Readonly<Record<string, string>>;
  startEdit(conversationId: string, messageId: string): void;
  clearEdit(conversationId: string): void;
}

export const useEditStore = create<EditStore>((set) => ({
  editingByConversation: {},
  startEdit: (conversationId, messageId) =>
    set((state) => ({
      editingByConversation: { ...state.editingByConversation, [conversationId]: messageId },
    })),
  clearEdit: (conversationId) =>
    set((state) => {
      if (!(conversationId in state.editingByConversation)) return state;
      const rest = { ...state.editingByConversation };
      delete rest[conversationId];
      return { editingByConversation: rest };
    }),
}));

export const selectEditing =
  (conversationId: string) =>
  (state: EditStore): string | undefined =>
    state.editingByConversation[conversationId];
