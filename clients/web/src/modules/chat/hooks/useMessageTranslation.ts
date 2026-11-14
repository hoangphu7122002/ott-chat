import { useCallback } from 'react';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { useAiStatus } from '@web/modules/chat/hooks/useAiStatus';
import { isConsentMissingError, isServiceUnavailableError } from '@web/modules/chat/model/ai';
import { useAiResultsStore } from '@web/stores/aiResultsStore';
import type { AiLang } from '@web/stores/aiResultsStore';

export function useMessageTranslation() {
  const chatService = useChatService();
  const { status: aiStatus, invalidateStatus } = useAiStatus();

  const runTranslate = useCallback(
    async (messageId: string, conversationId: string, targetLang: AiLang): Promise<void> => {
      const store = useAiResultsStore.getState();
      const existing = store.translationsByMessage[messageId]?.results[targetLang];
      if (existing !== undefined) {
        store.selectTranslationLang(messageId, targetLang);
        return;
      }

      store.startTranslation(messageId, targetLang);
      const result = await chatService.translateMessage({
        messageId,
        conversationId,
        targetLang,
      });

      const currentStore = useAiResultsStore.getState();
      if (result.ok) {
        currentStore.resolveTranslation(result.value);
        return;
      }

      currentStore.failTranslation(messageId, targetLang, result.error);
      if (isConsentMissingError(result.error)) {
        invalidateStatus();
        currentStore.openConsentPrompt({
          kind: 'translate',
          messageId,
          conversationId,
          targetLang,
        });
      } else if (isServiceUnavailableError(result.error)) {
        invalidateStatus();
      }
    },
    [chatService, invalidateStatus],
  );

  const requestTranslate = useCallback(
    (messageId: string, conversationId: string, targetLang: AiLang): void => {
      const store = useAiResultsStore.getState();
      const existing = store.translationsByMessage[messageId]?.results[targetLang];
      if (existing !== undefined) {
        store.selectTranslationLang(messageId, targetLang);
        return;
      }

      if (!aiStatus?.translate.enabled) return;
      if (!aiStatus.translate.hasConsent) {
        store.openConsentPrompt({
          kind: 'translate',
          messageId,
          conversationId,
          targetLang,
        });
        return;
      }

      void runTranslate(messageId, conversationId, targetLang);
    },
    [aiStatus, runTranslate],
  );

  return {
    translateEnabled: aiStatus?.translate.enabled ?? false,
    runTranslate,
    requestTranslate,
  };
}
