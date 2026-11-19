import { useCallback } from 'react';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import {
  usePerMessageAiAction,
  type PerMessageAiStoreOps,
} from '@web/modules/chat/hooks/usePerMessageAiAction';
import type { TranslateMessageResponse } from '@chat/contract/api/ai';

const TRANSLATION_STORE_OPS: PerMessageAiStoreOps<TranslateMessageResponse> = {
  readEntry: (store, messageId) => store.translationsByMessage[messageId],
  selectLang: (store, messageId, lang) => store.selectTranslationLang(messageId, lang),
  start: (store, messageId, lang) => store.startTranslation(messageId, lang),
  resolve: (store, response) => store.resolveTranslation(response),
  fail: (store, messageId, lang, error) => store.failTranslation(messageId, lang, error),
};

export function useMessageTranslation() {
  const chatService = useChatService();
  const invoke = useCallback(
    (input: {
      readonly messageId: string;
      readonly conversationId: string;
      readonly targetLang: 'vi' | 'en';
    }) => chatService.translateMessage(input),
    [chatService],
  );

  const { enabled, run, request } = usePerMessageAiAction({
    statusKey: 'translate',
    consentKind: 'translate',
    ops: TRANSLATION_STORE_OPS,
    invoke,
  });

  return {
    translateEnabled: enabled,
    runTranslate: run,
    requestTranslate: request,
  };
}
