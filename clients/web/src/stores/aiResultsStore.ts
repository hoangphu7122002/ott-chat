import { create } from 'zustand';
import type { SummarizeConversationResponse, TranslateMessageResponse } from '@chat/contract/api/ai';
import type { ApiError } from '@web/api';
import type { ChatMessage } from '@web/modules/chat/model/types';

export type AiLang = 'vi' | 'en';

export interface MessageTranslationResult {
  readonly text: string;
  readonly cached: boolean;
  readonly skipped?: boolean;
}

export interface MessageTranslationState {
  readonly activeLang: AiLang;
  readonly visible: boolean;
  readonly loading: boolean;
  readonly error: ApiError | null;
  readonly results: Partial<Record<AiLang, MessageTranslationResult>>;
}

export interface ConversationSummaryState {
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly targetLang: AiLang;
  readonly visible: boolean;
  readonly loading: boolean;
  readonly error: ApiError | null;
  readonly results: Partial<Record<AiLang, SummarizeConversationResponse>>;
}

export type PendingConsentAction =
  | {
      readonly kind: 'translate';
      readonly messageId: string;
      readonly conversationId: string;
      readonly targetLang: AiLang;
    }
  | {
      readonly kind: 'summarize';
      readonly conversationId: string;
      readonly fromSeq: number;
      readonly toSeq: number;
      readonly targetLang: AiLang;
    };

interface AiResultsStore {
  readonly translationsByMessage: Readonly<Record<string, MessageTranslationState>>;
  readonly summariesByConversation: Readonly<Record<string, ConversationSummaryState>>;
  readonly dismissedUnreadByConversation: Readonly<Record<string, boolean>>;
  readonly pendingConsent: PendingConsentAction | null;

  startTranslation(messageId: string, targetLang: AiLang): void;
  resolveTranslation(response: TranslateMessageResponse): void;
  failTranslation(messageId: string, targetLang: AiLang, error: ApiError): void;
  selectTranslationLang(messageId: string, lang: AiLang): void;
  setTranslationVisible(messageId: string, visible: boolean): void;
  pruneRetractedMessages(messages: readonly ChatMessage[]): void;

  startSummary(conversationId: string, fromSeq: number, toSeq: number, targetLang: AiLang): void;
  resolveSummary(response: SummarizeConversationResponse): void;
  failSummary(conversationId: string, error: ApiError): void;
  setSummaryLang(conversationId: string, lang: AiLang): void;
  setSummaryVisible(conversationId: string, visible: boolean): void;

  dismissUnreadBanner(conversationId: string): void;
  openConsentPrompt(action: PendingConsentAction): void;
  closeConsentPrompt(): void;
  reset(): void;
}

/**
 * RAM-only store for ephemeral AI outputs (translations, summaries, banner dismissals,
 * pending privacy consent action) — `D-119` & `D-142`: AI outputs are never written
 * to IndexedDB or `localStorage`, and cleared unconditionally on sign-out.
 */
export const useAiResultsStore = create<AiResultsStore>((set, get) => ({
  translationsByMessage: {},
  summariesByConversation: {},
  dismissedUnreadByConversation: {},
  pendingConsent: null,

  startTranslation: (messageId, targetLang) => {
    const existing = get().translationsByMessage[messageId];
    set({
      translationsByMessage: {
        ...get().translationsByMessage,
        [messageId]: {
          activeLang: targetLang,
          visible: true,
          loading: true,
          error: null,
          results: existing?.results ?? {},
        },
      },
    });
  },

  resolveTranslation: (response) => {
    const existing = get().translationsByMessage[response.messageId];
    const nextResult: MessageTranslationResult = {
      text: response.text,
      cached: response.cached,
      ...(response.skipped !== undefined ? { skipped: response.skipped } : {}),
    };
    set({
      translationsByMessage: {
        ...get().translationsByMessage,
        [response.messageId]: {
          activeLang: response.targetLang,
          visible: true,
          loading: false,
          error: null,
          results: {
            ...(existing?.results ?? {}),
            [response.targetLang]: nextResult,
          },
        },
      },
    });
  },

  failTranslation: (messageId, targetLang, error) => {
    const existing = get().translationsByMessage[messageId];
    set({
      translationsByMessage: {
        ...get().translationsByMessage,
        [messageId]: {
          activeLang: targetLang,
          visible: true,
          loading: false,
          error,
          results: existing?.results ?? {},
        },
      },
    });
  },

  selectTranslationLang: (messageId, lang) => {
    const existing = get().translationsByMessage[messageId];
    if (!existing) return;
    set({
      translationsByMessage: {
        ...get().translationsByMessage,
        [messageId]: {
          ...existing,
          activeLang: lang,
          visible: true,
          error: null,
        },
      },
    });
  },

  setTranslationVisible: (messageId, visible) => {
    const existing = get().translationsByMessage[messageId];
    if (!existing) return;
    set({
      translationsByMessage: {
        ...get().translationsByMessage,
        [messageId]: { ...existing, visible },
      },
    });
  },

  pruneRetractedMessages: (messages) => {
    const current = get().translationsByMessage;
    let changed = false;
    const retractedIds = new Set<string>();
    for (const msg of messages) {
      if (msg.status === 'sent' && msg.retractedAt !== undefined && msg.id in current) {
        retractedIds.add(msg.id);
        changed = true;
      }
    }
    if (!changed) return;
    set({
      translationsByMessage: Object.fromEntries(
        Object.entries(current).filter(([id]) => !retractedIds.has(id)),
      ),
    });
  },

  startSummary: (conversationId, fromSeq, toSeq, targetLang) => {
    const existing = get().summariesByConversation[conversationId];
    const sameRange = existing !== undefined && existing.fromSeq === fromSeq && existing.toSeq === toSeq;
    set({
      summariesByConversation: {
        ...get().summariesByConversation,
        [conversationId]: {
          fromSeq,
          toSeq,
          targetLang,
          visible: true,
          loading: true,
          error: null,
          results: sameRange ? existing.results : {},
        },
      },
    });
  },

  resolveSummary: (response) => {
    const existing = get().summariesByConversation[response.conversationId];
    const sameRange =
      existing !== undefined && existing.fromSeq === response.fromSeq && existing.toSeq === response.toSeq;
    set({
      summariesByConversation: {
        ...get().summariesByConversation,
        [response.conversationId]: {
          fromSeq: response.fromSeq,
          toSeq: response.toSeq,
          targetLang: response.targetLang,
          visible: true,
          loading: false,
          error: null,
          results: {
            ...(sameRange ? existing.results : {}),
            [response.targetLang]: response,
          },
        },
      },
    });
  },

  failSummary: (conversationId, error) => {
    const existing = get().summariesByConversation[conversationId];
    if (!existing) return;
    set({
      summariesByConversation: {
        ...get().summariesByConversation,
        [conversationId]: {
          ...existing,
          loading: false,
          error,
        },
      },
    });
  },

  setSummaryLang: (conversationId, lang) => {
    const existing = get().summariesByConversation[conversationId];
    if (!existing) return;
    set({
      summariesByConversation: {
        ...get().summariesByConversation,
        [conversationId]: {
          ...existing,
          targetLang: lang,
          visible: true,
          error: null,
        },
      },
    });
  },

  setSummaryVisible: (conversationId, visible) => {
    const existing = get().summariesByConversation[conversationId];
    if (!existing) return;
    set({
      summariesByConversation: {
        ...get().summariesByConversation,
        [conversationId]: { ...existing, visible },
      },
    });
  },

  dismissUnreadBanner: (conversationId) => {
    set({
      dismissedUnreadByConversation: {
        ...get().dismissedUnreadByConversation,
        [conversationId]: true,
      },
    });
  },

  openConsentPrompt: (action) => {
    set({ pendingConsent: action });
  },

  closeConsentPrompt: () => {
    set({ pendingConsent: null });
  },

  reset: () => {
    set({
      translationsByMessage: {},
      summariesByConversation: {},
      dismissedUnreadByConversation: {},
      pendingConsent: null,
    });
  },
}));
