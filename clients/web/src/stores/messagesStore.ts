import { create } from 'zustand';
import { merge } from '@web/modules/chat/model/merge';
import { confirm, settle, tap, view } from '@web/modules/chat/model/reactionIntent';
import type { ReactionIntent, ReactionRequest } from '@web/modules/chat/model/reactionIntent';
import type { ChatMessage, SentMessage } from '@web/modules/chat/model/types';

interface ConversationMessages {
  readonly messages: readonly ChatMessage[];
  /** The cursor for the next `getMessages` call — `null` once there is no more history (FR-3.2). */
  readonly nextBeforeSeq: number | null;
}

const EMPTY: ConversationMessages = { messages: [], nextBeforeSeq: null };

/** What `settleReaction` tells its caller to do next. */
export interface ReactionSettled {
  readonly send: ReactionRequest | null;
  readonly resync: boolean;
}

const NOTHING_TO_DO: ReactionSettled = { send: null, resync: false };

interface MessagesStore {
  readonly byConversation: Readonly<Record<string, ConversationMessages>>;

  /**
   * The caller's reaction intents, per conversation, per message id — one per
   * message with a reaction request in flight (`model/reactionIntent.ts`,
   * Q-9, Q-10). Every message `mergeMessages` receives for one of these is
   * what the server said (`confirmed`), and is stored with the last tap
   * (`wanted`) laid over it, whatever the source: a frame, a page, a sync.
   */
  readonly reactionIntents: Readonly<Record<string, Readonly<Record<string, ReactionIntent>>>>;

  /**
   * Folds `incoming` into `conversationId`'s list through `model.merge` — the
   * one function that decides what the list contains (ADR-007 §1, §2). A
   * history page, an optimistic send, and a server response all call this;
   * nothing else writes `byConversation.messages` (ADR-007 §5: this store
   * holds the result, it does not decide it).
   */
  mergeMessages(conversationId: string, incoming: readonly ChatMessage[]): void;

  setNextBeforeSeq(conversationId: string, nextBeforeSeq: number | null): void;

  /**
   * A tap on a reaction chip or the picker (FR-5.5). Shows the tap at once and
   * returns the request to start, or `null` when one is already in flight for
   * this message (the tap is coalesced; the last tap wins).
   */
  tapReaction(conversationId: string, messageId: string, code: string): ReactionRequest | null;

  /** The request `tapReaction` (or a previous settle) returned has settled. */
  settleReaction(conversationId: string, messageId: string, ok: boolean): ReactionSettled;

  /** Forgets one conversation's messages — the user is no longer in it (D-119, release #10 T3). */
  drop(conversationId: string): void;

  /** Forgets every conversation's messages — sign-out (D-119). */
  reset(): void;
}

export const useMessagesStore = create<MessagesStore>((set, get) => {
  /** The one place `byConversation.messages` changes: `model.merge`, nothing else. */
  const write = (conversationId: string, incoming: readonly ChatMessage[]) => {
    const current = get().byConversation[conversationId] ?? EMPTY;
    set({
      byConversation: {
        ...get().byConversation,
        [conversationId]: { ...current, messages: merge(current.messages, incoming) },
      },
    });
  };

  return {
    byConversation: {},

    reactionIntents: {},

    mergeMessages: (conversationId, incoming) => {
      const intents = get().reactionIntents[conversationId];
      if (!intents) {
        write(conversationId, incoming);
        return;
      }

      let nextIntents = intents;
      const overlaid = incoming.map((message) => {
        const intent = message.status === 'sent' ? nextIntents[message.id] : undefined;
        if (!intent || message.status !== 'sent') return message;
        const confirmed = confirm(intent, message.reactions ?? []);
        nextIntents = { ...nextIntents, [message.id]: confirmed };
        return { ...message, reactions: view(confirmed) };
      });
      if (nextIntents !== intents) {
        set({ reactionIntents: { ...get().reactionIntents, [conversationId]: nextIntents } });
      }
      write(conversationId, overlaid);
    },

    tapReaction: (conversationId, messageId, code) => {
      const live = findSent(get().byConversation[conversationId]?.messages, messageId);
      if (!live) return null;

      const intents = get().reactionIntents[conversationId] ?? {};
      const result = tap(intents[messageId], live.reactions ?? [], code);
      set({
        reactionIntents: {
          ...get().reactionIntents,
          [conversationId]: { ...intents, [messageId]: result.intent },
        },
      });
      write(conversationId, [{ ...live, reactions: view(result.intent) }]);
      return result.send;
    },

    settleReaction: (conversationId, messageId, ok) => {
      const intents = get().reactionIntents[conversationId];
      const intent = intents?.[messageId];
      // Signed out, or the conversation was dropped, while the request was in flight.
      if (!intents || !intent) return NOTHING_TO_DO;

      const result = settle(intent, ok);
      const rest = Object.fromEntries(Object.entries(intents).filter(([id]) => id !== messageId));
      set({
        reactionIntents: {
          ...get().reactionIntents,
          [conversationId]: result.intent ? { ...intents, [messageId]: result.intent } : rest,
        },
      });
      const live = findSent(get().byConversation[conversationId]?.messages, messageId);
      if (live) write(conversationId, [{ ...live, reactions: result.reactions }]);
      return { send: result.send, resync: result.resync };
    },

    setNextBeforeSeq: (conversationId, nextBeforeSeq) => {
      const current = get().byConversation[conversationId] ?? EMPTY;
      set({
        byConversation: { ...get().byConversation, [conversationId]: { ...current, nextBeforeSeq } },
      });
    },

    drop: (conversationId) => {
      if (!(conversationId in get().byConversation) && !(conversationId in get().reactionIntents)) return;
      set({
        byConversation: without(get().byConversation, conversationId),
        reactionIntents: without(get().reactionIntents, conversationId),
      });
    },

    reset: () => {
      set({ byConversation: {}, reactionIntents: {} });
    },
  };
});

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([id]) => id !== key));
}

function findSent(messages: readonly ChatMessage[] | undefined, messageId: string): SentMessage | undefined {
  return messages?.find(
    (message): message is SentMessage => message.status === 'sent' && message.id === messageId,
  );
}

export function selectMessages(conversationId: string) {
  return (state: MessagesStore): readonly ChatMessage[] =>
    (state.byConversation[conversationId] ?? EMPTY).messages;
}

export function selectNextBeforeSeq(conversationId: string) {
  return (state: MessagesStore): number | null =>
    (state.byConversation[conversationId] ?? EMPTY).nextBeforeSeq;
}
