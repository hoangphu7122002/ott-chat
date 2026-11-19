import { create } from 'zustand';
import type { MemberDto } from '@chat/contract/api/member';
import { withAdvancedDelivered, withAdvancedRead } from '@web/modules/chat/model/read-position';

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
  /**
   * Who has **left** each conversation (T10's `MemberPageDto.formerMembers`,
   * drawn by T14). It arrives in the same response as `items` and is kept
   * beside it for one reason: a message from somebody who has since left still
   * has to carry their name, and `items` no longer holds it.
   *
   * Deliberately a second record rather than a field merged into the first —
   * everything that *counts* people ("N members", "seen by N") reads
   * `membersByConversation`, and a single list would make miscounting the
   * default rather than something you have to write out.
   */
  readonly formerMembersByConversation: Readonly<Record<string, readonly MemberDto[]>>;
  setMembers(
    conversationId: string,
    members: readonly MemberDto[],
    formerMembers?: readonly MemberDto[],
  ): void;
  /**
   * A `ReadFrame` landed: raise one member's `lastReadSeq` in place (FR-3.7).
   * The one write that does not come from `useReadReceipts`; it is
   * `withAdvancedRead`'s rule — monotonic, and a no-op for anyone not loaded.
   */
  advanceRead(conversationId: string, userId: string, lastReadSeq: number): void;
  /**
   * A `DeliveredFrame` landed (FR-3.7, D-165): raise one member's
   * `lastDeliveredSeq` in place — the second tick. Same rule as `advanceRead`.
   */
  advanceDelivered(conversationId: string, userId: string, lastDeliveredSeq: number): void;
  clear(conversationId: string): void;
  /** Forgets every conversation — sign-out (D-119). */
  reset(): void;
}

const EMPTY: readonly MemberDto[] = [];

export const useReadStateStore = create<ReadStateStore>((set) => ({
  membersByConversation: {},
  formerMembersByConversation: {},

  setMembers: (conversationId, members, formerMembers = EMPTY) => {
    set((state) => ({
      membersByConversation: { ...state.membersByConversation, [conversationId]: members },
      formerMembersByConversation: {
        ...state.formerMembersByConversation,
        [conversationId]: formerMembers,
      },
    }));
  },

  advanceRead: (conversationId, userId, lastReadSeq) => {
    set((state) => {
      const current = state.membersByConversation[conversationId];
      if (current === undefined) return state;
      const next = withAdvancedRead(current, userId, lastReadSeq);
      if (next === current) return state;
      return { membersByConversation: { ...state.membersByConversation, [conversationId]: next } };
    });
  },

  advanceDelivered: (conversationId, userId, lastDeliveredSeq) => {
    set((state) => {
      const current = state.membersByConversation[conversationId];
      if (current === undefined) return state;
      const next = withAdvancedDelivered(current, userId, lastDeliveredSeq);
      if (next === current) return state;
      return { membersByConversation: { ...state.membersByConversation, [conversationId]: next } };
    });
  },

  clear: (conversationId) => {
    set((state) => ({
      membersByConversation: Object.fromEntries(
        Object.entries(state.membersByConversation).filter(([id]) => id !== conversationId),
      ),
      formerMembersByConversation: Object.fromEntries(
        Object.entries(state.formerMembersByConversation).filter(([id]) => id !== conversationId),
      ),
    }));
  },

  reset: () => {
    set({ membersByConversation: {} });
  },
}));
