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
  /**
   * Whether a list has arrived at all. `[]` alone cannot say it: before the
   * first response it would read as "you have no conversations", which is
   * what the list screen used to tell a user with unread messages (W-15).
   */
  readonly loaded: boolean;
  setConversations(conversations: readonly ConversationDto[]): void;
  /** Back to "nothing loaded" — sign-out, so the next user never sees this one's list (D-119). */
  reset(): void;
}

export const useConversationsStore = create<ConversationsStore>((set) => ({
  conversations: [],
  loaded: false,
  setConversations: (conversations) => {
    set({ conversations, loaded: true });
  },
  reset: () => {
    set({ conversations: [], loaded: false });
  },
}));
