import { useCallback } from 'react';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import {
  usePerMessageAiAction,
  type PerMessageAiStoreOps,
} from '@web/modules/chat/hooks/usePerMessageAiAction';
import type { AskAiResponse } from '@chat/contract/api/ai';

const ASK_STORE_OPS: PerMessageAiStoreOps<AskAiResponse> = {
  readEntry: (store, messageId) => store.asksByMessage[messageId],
  selectLang: (store, messageId, lang) => store.selectAskLang(messageId, lang),
  start: (store, messageId, lang) => store.startAsk(messageId, lang),
  resolve: (store, response) => store.resolveAsk(response),
  fail: (store, messageId, lang, error) => store.failAsk(messageId, lang, error),
};

/**
 * FR-10.4, D-154 — drives contextual `@ottAI` ask requests (`POST /api/v1/ai/ask`)
 * with RAM-only caching (`aiResultsStore`), consent prompting, and fail-closed kill-switch refresh.
 */
export function useAiAssistant() {
  const chatService = useChatService();
  const invoke = useCallback(
    (input: {
      readonly messageId: string;
      readonly conversationId: string;
      readonly targetLang: 'vi' | 'en';
    }) => chatService.askAi(input),
    [chatService],
  );

  const { enabled, run, request } = usePerMessageAiAction({
    statusKey: 'smartReply',
    consentKind: 'ask',
    ops: ASK_STORE_OPS,
    invoke,
  });

  return {
    smartReplyEnabled: enabled,
    runAsk: run,
    requestAsk: request,
  };
}
