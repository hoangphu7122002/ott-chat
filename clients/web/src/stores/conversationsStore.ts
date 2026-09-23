import { create } from 'zustand';
import type { ConversationDto } from '@chat/contract/api/conversation';

/**
 * Conversations are pushed at the client, not asked for (ADR-007 §5, D-107) —
 * this store holds whatever `chatService.listConversations()` returns. It
 * decides nothing about the list; that is `chatService`'s job (and, from
 * release #4, the socket's).
 */
interface ConversationsStore {
  readonly conversations: readonly ConversationDto[];
  setConversations(conversations: readonly ConversationDto[]): void;
}

export const useConversationsStore = create<ConversationsStore>((set) => ({
  conversations: [],
  setConversations: (conversations) => {
    set({ conversations });
  },
}));
