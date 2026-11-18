import { create } from 'zustand';
import type {
  AskAiResponse,
  SummarizeConversationResponse,
  TranslateMessageResponse,
} from '@chat/contract/api/ai';
import type { ApiError } from '@web/api';
import type { ChatMessage } from '@web/modules/chat/model/types';

export type AiLang = 'vi' | 'en';

export interface PerMessageAiState<TResult> {
  readonly activeLang: AiLang;
  readonly visible: boolean;
  readonly loading: boolean;
  readonly error: ApiError | null;
  readonly results: Partial<Record<AiLang, TResult>>;
}

export interface MessageTranslationResult {
  readonly text: string;
  readonly cached: boolean;
  readonly skipped?: boolean;
}

export type MessageTranslationState = PerMessageAiState<MessageTranslationResult>;

export interface ConversationSummaryState {
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly targetLang: AiLang;
  readonly visible: boolean;
  readonly loading: boolean;
  readonly error: ApiError | null;
  readonly results: Partial<Record<AiLang, SummarizeConversationResponse>>;
}

export interface MessageAskResult {
  readonly answer: string;
  readonly contextCount: number;
  readonly cached: boolean;
}

export type MessageAskState = PerMessageAiState<MessageAskResult>;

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
    }
  | {
      readonly kind: 'ask';
      readonly messageId: string;
      readonly conversationId: string;
      readonly targetLang: AiLang;
    };

interface AiResultsStore {
  readonly translationsByMessage: Readonly<Record<string, MessageTranslationState>>;
  readonly summariesByConversation: Readonly<Record<string, ConversationSummaryState>>;
  readonly asksByMessage: Readonly<Record<string, MessageAskState>>;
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

  startAsk(messageId: string, targetLang: AiLang): void;
  resolveAsk(response: AskAiResponse): void;
  failAsk(messageId: string, targetLang: AiLang, error: ApiError): void;
  selectAskLang(messageId: string, lang: AiLang): void;
  setAskVisible(messageId: string, visible: boolean): void;

  dismissUnreadBanner(conversationId: string): void;
  openConsentPrompt(action: PendingConsentAction): void;
  closeConsentPrompt(): void;
  reset(): void;
}

function withMessageLoading<T>(
  map: Readonly<Record<string, PerMessageAiState<T>>>,
  messageId: string,
  targetLang: AiLang,
): Readonly<Record<string, PerMessageAiState<T>>> {
  return {
    ...map,
    [messageId]: {
      activeLang: targetLang,
      visible: true,
      loading: true,
      error: null,
      results: map[messageId]?.results ?? {},
    },
  };
}

function withMessageResolved<T>(
  map: Readonly<Record<string, PerMessageAiState<T>>>,
  messageId: string,
  targetLang: AiLang,
  result: T,
): Readonly<Record<string, PerMessageAiState<T>>> {
  return {
    ...map,
    [messageId]: {
      activeLang: targetLang,
      visible: true,
      loading: false,
      error: null,
      results: {
        ...(map[messageId]?.results ?? {}),
        [targetLang]: result,
      },
    },
  };
}

function withMessageFailed<T>(
  map: Readonly<Record<string, PerMessageAiState<T>>>,
  messageId: string,
  targetLang: AiLang,
  error: ApiError,
): Readonly<Record<string, PerMessageAiState<T>>> {
  return {
    ...map,
    [messageId]: {
      activeLang: targetLang,
      visible: true,
      loading: false,
      error,
      results: map[messageId]?.results ?? {},
    },
  };
}

function withMessageLang<T>(
  map: Readonly<Record<string, PerMessageAiState<T>>>,
  messageId: string,
  lang: AiLang,
): Readonly<Record<string, PerMessageAiState<T>>> | null {
  const existing = map[messageId];
  if (!existing) return null;
  return { ...map, [messageId]: { ...existing, activeLang: lang, visible: true, error: null } };
}

function withMessageVisible<T>(
  map: Readonly<Record<string, PerMessageAiState<T>>>,
  messageId: string,
  visible: boolean,
): Readonly<Record<string, PerMessageAiState<T>>> | null {
  const existing = map[messageId];
  if (!existing) return null;
  return { ...map, [messageId]: { ...existing, visible } };
}

function pruneMapByKeys<T>(
  map: Readonly<Record<string, T>>,
  retractedIds: ReadonlySet<string>,
): Readonly<Record<string, T>> | undefined {
  let hits = 0;
  for (const id of retractedIds) {
    if (id in map) hits += 1;
  }
  if (hits === 0) return undefined;
  return Object.fromEntries(Object.entries(map).filter(([id]) => !retractedIds.has(id)));
}

/**
 * RAM-only store for ephemeral AI outputs (translations, summaries, @ottAI replies, banner dismissals,
 * pending privacy consent action) — `D-119`, `D-142`, `D-144`: AI outputs are never written
 * to IndexedDB or `localStorage`, and cleared unconditionally on sign-out.
 */
export const useAiResultsStore = create<AiResultsStore>((set, get) => ({
  translationsByMessage: {},
  summariesByConversation: {},
  asksByMessage: {},
  dismissedUnreadByConversation: {},
  pendingConsent: null,

  startTranslation: (messageId, targetLang) => {
    set({ translationsByMessage: withMessageLoading(get().translationsByMessage, messageId, targetLang) });
  },

  resolveTranslation: (response) => {
    const nextResult: MessageTranslationResult = {
      text: response.text,
      cached: response.cached,
      ...(response.skipped !== undefined ? { skipped: response.skipped } : {}),
    };
    set({
      translationsByMessage: withMessageResolved(
        get().translationsByMessage,
        response.messageId,
        response.targetLang,
        nextResult,
      ),
    });
  },

  failTranslation: (messageId, targetLang, error) => {
    set({
      translationsByMessage: withMessageFailed(get().translationsByMessage, messageId, targetLang, error),
    });
  },

  selectTranslationLang: (messageId, lang) => {
    const next = withMessageLang(get().translationsByMessage, messageId, lang);
    if (next !== null) set({ translationsByMessage: next });
  },

  setTranslationVisible: (messageId, visible) => {
    const next = withMessageVisible(get().translationsByMessage, messageId, visible);
    if (next !== null) set({ translationsByMessage: next });
  },

  pruneRetractedMessages: (messages) => {
    const retractedIds = new Set<string>();
    for (const msg of messages) {
      if (msg.status === 'sent' && msg.retractedAt !== undefined) {
        retractedIds.add(msg.id);
      }
    }
    if (retractedIds.size === 0) return;

    const nextTranslations = pruneMapByKeys(get().translationsByMessage, retractedIds);
    const nextAsks = pruneMapByKeys(get().asksByMessage, retractedIds);
    if (nextTranslations === undefined && nextAsks === undefined) return;
    set({
      ...(nextTranslations !== undefined ? { translationsByMessage: nextTranslations } : {}),
      ...(nextAsks !== undefined ? { asksByMessage: nextAsks } : {}),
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

  startAsk: (messageId, targetLang) => {
    set({ asksByMessage: withMessageLoading(get().asksByMessage, messageId, targetLang) });
  },

  resolveAsk: (response) => {
    set({
      asksByMessage: withMessageResolved(get().asksByMessage, response.messageId, response.targetLang, {
        answer: response.answer,
        contextCount: response.contextCount,
        cached: response.cached,
      }),
    });
  },

  failAsk: (messageId, targetLang, error) => {
    set({ asksByMessage: withMessageFailed(get().asksByMessage, messageId, targetLang, error) });
  },

  selectAskLang: (messageId, lang) => {
    const next = withMessageLang(get().asksByMessage, messageId, lang);
    if (next !== null) set({ asksByMessage: next });
  },

  setAskVisible: (messageId, visible) => {
    const next = withMessageVisible(get().asksByMessage, messageId, visible);
    if (next !== null) set({ asksByMessage: next });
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
      asksByMessage: {},
      dismissedUnreadByConversation: {},
      pendingConsent: null,
    });
  },
}));
