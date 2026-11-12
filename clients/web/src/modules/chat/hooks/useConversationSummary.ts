import { useCallback } from 'react';
import { useAiStatus } from '@web/modules/chat/hooks/useAiStatus';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { isConsentMissingError, isServiceUnavailableError } from '@web/modules/chat/model/ai';
import { useAiResultsStore } from '@web/stores/aiResultsStore';
import type { AiLang } from '@web/stores/aiResultsStore';

export function useConversationSummary() {
  const chatService = useChatService();
  const { status: aiStatus, invalidateStatus } = useAiStatus();

  const runSummarize = useCallback(
    async (conversationId: string, fromSeq: number, toSeq: number, targetLang: AiLang): Promise<void> => {
      const store = useAiResultsStore.getState();
      const existingState = store.summariesByConversation[conversationId];
      if (
        existingState !== undefined &&
        existingState.fromSeq === fromSeq &&
        existingState.toSeq === toSeq &&
        existingState.results[targetLang] !== undefined
      ) {
        store.setSummaryLang(conversationId, targetLang);
        return;
      }

      store.startSummary(conversationId, fromSeq, toSeq, targetLang);
      const result = await chatService.summarizeConversation({
        conversationId,
        fromSeq,
        toSeq,
        targetLang,
      });

      const currentStore = useAiResultsStore.getState();
      if (result.ok) {
        currentStore.resolveSummary(result.value);
        return;
      }

      currentStore.failSummary(conversationId, result.error);
      if (isConsentMissingError(result.error)) {
        invalidateStatus();
        currentStore.openConsentPrompt({
          kind: 'summarize',
          conversationId,
          fromSeq,
          toSeq,
          targetLang,
        });
      } else if (isServiceUnavailableError(result.error)) {
        invalidateStatus();
      }
    },
    [chatService, invalidateStatus],
  );

  const requestSummarize = useCallback(
    (conversationId: string, fromSeq: number, toSeq: number, targetLang: AiLang): void => {
      const store = useAiResultsStore.getState();
      const existingState = store.summariesByConversation[conversationId];
      if (
        existingState !== undefined &&
        existingState.fromSeq === fromSeq &&
        existingState.toSeq === toSeq &&
        existingState.results[targetLang] !== undefined
      ) {
        store.setSummaryLang(conversationId, targetLang);
        return;
      }

      if (!aiStatus?.summarize.enabled) return;
      if (!aiStatus.summarize.hasConsent) {
        store.openConsentPrompt({
          kind: 'summarize',
          conversationId,
          fromSeq,
          toSeq,
          targetLang,
        });
        return;
      }

      void runSummarize(conversationId, fromSeq, toSeq, targetLang);
    },
    [aiStatus, runSummarize],
  );

  return {
    summarizeEnabled: aiStatus?.summarize.enabled ?? false,
    runSummarize,
    requestSummarize,
  };
}
