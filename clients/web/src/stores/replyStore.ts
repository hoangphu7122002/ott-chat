import { create } from 'zustand';

/**
 * "I am replying to message `messageId`" — the composer's draft pointer
 * (FR-5.7). One per conversation, so switching threads and coming back keeps
 * the quote bar the way it was left; never persisted, a reload starts clean.
 *
 * Only an **id**, never a copy of the message: the quote bar and the sent
 * bubble both resolve it through `buildQuote` against what the thread holds,
 * so there is no second list that could disagree with the first (ADR-007 §2).
 */
interface ReplyStore {
  readonly draftByConversation: Readonly<Record<string, string>>;
  setReply(conversationId: string, messageId: string): void;
  clearReply(conversationId: string): void;
}

export const useReplyStore = create<ReplyStore>((set) => ({
  draftByConversation: {},
  setReply: (conversationId, messageId) =>
    set((state) => ({ draftByConversation: { ...state.draftByConversation, [conversationId]: messageId } })),
  clearReply: (conversationId) =>
    set((state) => {
      if (!(conversationId in state.draftByConversation)) return state;
      const rest = { ...state.draftByConversation };
      delete rest[conversationId];
      return { draftByConversation: rest };
    }),
}));

export const selectReplyDraft =
  (conversationId: string) =>
  (state: ReplyStore): string | undefined =>
    state.draftByConversation[conversationId];
