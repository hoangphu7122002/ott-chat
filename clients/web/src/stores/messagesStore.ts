import { create } from 'zustand';
import { merge } from '@web/modules/chat/model/merge';
import type { ChatMessage } from '@web/modules/chat/model/types';

interface ConversationMessages {
  readonly messages: readonly ChatMessage[];
  /** The cursor for the next `getMessages` call — `null` once there is no more history (FR-3.2). */
  readonly nextBeforeSeq: number | null;
}

const EMPTY: ConversationMessages = { messages: [], nextBeforeSeq: null };

interface MessagesStore {
  readonly byConversation: Readonly<Record<string, ConversationMessages>>;

  /**
   * Folds `incoming` into `conversationId`'s list through `model.merge` — the
   * one function that decides what the list contains (ADR-007 §1, §2). A
   * history page, an optimistic send, and a server response all call this;
   * nothing else writes `byConversation.messages` (ADR-007 §5: this store
   * holds the result, it does not decide it).
   */
  mergeMessages(conversationId: string, incoming: readonly ChatMessage[]): void;

  setNextBeforeSeq(conversationId: string, nextBeforeSeq: number | null): void;

  /** Forgets one conversation's messages — the user is no longer in it (D-119, release #10 T3). */
  drop(conversationId: string): void;

  /** Forgets every conversation's messages — sign-out (D-119). */
  reset(): void;
}

export const useMessagesStore = create<MessagesStore>((set, get) => ({
  byConversation: {},

  mergeMessages: (conversationId, incoming) => {
    const current = get().byConversation[conversationId] ?? EMPTY;
    set({
      byConversation: {
        ...get().byConversation,
        [conversationId]: { ...current, messages: merge(current.messages, incoming) },
      },
    });
  },

  setNextBeforeSeq: (conversationId, nextBeforeSeq) => {
    const current = get().byConversation[conversationId] ?? EMPTY;
    set({
      byConversation: { ...get().byConversation, [conversationId]: { ...current, nextBeforeSeq } },
    });
  },

  drop: (conversationId) => {
    if (!(conversationId in get().byConversation)) return;
    set({
      byConversation: Object.fromEntries(
        Object.entries(get().byConversation).filter(([id]) => id !== conversationId),
      ),
    });
  },

  reset: () => {
    set({ byConversation: {} });
  },
}));

export function selectMessages(conversationId: string) {
  return (state: MessagesStore): readonly ChatMessage[] =>
    (state.byConversation[conversationId] ?? EMPTY).messages;
}

export function selectNextBeforeSeq(conversationId: string) {
  return (state: MessagesStore): number | null =>
    (state.byConversation[conversationId] ?? EMPTY).nextBeforeSeq;
}
