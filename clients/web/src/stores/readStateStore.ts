import { create } from 'zustand';
import type { MemberDto } from '@chat/contract/api/member';

/**
 * Who is in the open conversation and how far each has read (FR-3.7, FR-9.2)
 * — release #7, T4.
 *
 * A store rather than a prop threaded down, for one reason: the only place
 * that needs this is the footer under each message, and the only way a prop
 * reaches there is through `MessageBubble`, which both release #6 and #7 were
 * built specifically not to open. The read marks are conversation-wide state
 * that many rows read and one hook writes — which is what a store is for.
 *
 * `useReadReceipts` is the only writer. Everything else reads.
 */
interface ReadStateStore {
  /** Keyed by conversation id; a conversation nobody has opened has no entry. */
  readonly membersByConversation: Readonly<Record<string, readonly MemberDto[]>>;
  setMembers(conversationId: string, members: readonly MemberDto[]): void;
  clear(conversationId: string): void;
  /** Forgets every conversation — sign-out (D-119). */
  reset(): void;
}

export const useReadStateStore = create<ReadStateStore>((set) => ({
  membersByConversation: {},

  setMembers: (conversationId, members) => {
    set((state) => ({
      membersByConversation: { ...state.membersByConversation, [conversationId]: members },
    }));
  },

  clear: (conversationId) => {
    set((state) => ({
      membersByConversation: Object.fromEntries(
        Object.entries(state.membersByConversation).filter(([id]) => id !== conversationId),
      ),
    }));
  },

  reset: () => {
    set({ membersByConversation: {} });
  },
}));
