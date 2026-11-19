import { useCallback } from 'react';
import type { ApiError, ApiResult } from '@web/api';
import { useAiStatus } from '@web/modules/chat/hooks/useAiStatus';
import { isConsentMissingError, isServiceUnavailableError } from '@web/modules/chat/model/ai';
import { useAiResultsStore } from '@web/stores/aiResultsStore';
import type { AiLang, PerMessageAiState } from '@web/stores/aiResultsStore';

type PerMessageStore = ReturnType<typeof useAiResultsStore.getState>;

export interface PerMessageAiStoreOps<TResponse> {
  readonly readEntry: (store: PerMessageStore, messageId: string) => PerMessageAiState<unknown> | undefined;
  readonly selectLang: (store: PerMessageStore, messageId: string, lang: AiLang) => void;
  readonly start: (store: PerMessageStore, messageId: string, lang: AiLang) => void;
  readonly resolve: (store: PerMessageStore, response: TResponse) => void;
  readonly fail: (store: PerMessageStore, messageId: string, lang: AiLang, error: ApiError) => void;
}

export interface PerMessageAiActionConfig<TResponse> {
  readonly statusKey: 'translate' | 'smartReply';
  readonly consentKind: 'translate' | 'ask';
  readonly ops: PerMessageAiStoreOps<TResponse>;
  readonly invoke: (input: {
    readonly messageId: string;
    readonly conversationId: string;
    readonly targetLang: AiLang;
  }) => Promise<ApiResult<TResponse>>;
}

/**
 * Shared orchestration for per-message AI calls (translate & `@ottAI` ask):
 * handles RAM cache hits, privacy consent prompting, and fail-closed status invalidation.
 */
export function usePerMessageAiAction<TResponse>(config: PerMessageAiActionConfig<TResponse>) {
  const { status: aiStatus, invalidateStatus } = useAiStatus();
  const { statusKey, consentKind, ops, invoke } = config;

  const run = useCallback(
    async (messageId: string, conversationId: string, targetLang: AiLang): Promise<void> => {
      const store = useAiResultsStore.getState();
      if (ops.readEntry(store, messageId)?.results[targetLang] !== undefined) {
        ops.selectLang(store, messageId, targetLang);
        return;
      }

      ops.start(store, messageId, targetLang);
      const result = await invoke({ messageId, conversationId, targetLang });

      const currentStore = useAiResultsStore.getState();
      if (result.ok) {
        ops.resolve(currentStore, result.value);
        return;
      }

      ops.fail(currentStore, messageId, targetLang, result.error);
      if (isConsentMissingError(result.error)) {
        invalidateStatus();
        currentStore.openConsentPrompt({ kind: consentKind, messageId, conversationId, targetLang });
      } else if (isServiceUnavailableError(result.error)) {
        invalidateStatus();
      }
    },
    [consentKind, invalidateStatus, invoke, ops],
  );

  const request = useCallback(
    (messageId: string, conversationId: string, targetLang: AiLang): void => {
      const store = useAiResultsStore.getState();
      if (ops.readEntry(store, messageId)?.results[targetLang] !== undefined) {
        ops.selectLang(store, messageId, targetLang);
        return;
      }

      const featureStatus = aiStatus?.[statusKey];
      if (!featureStatus?.enabled) return;
      if (!featureStatus.hasConsent) {
        store.openConsentPrompt({ kind: consentKind, messageId, conversationId, targetLang });
        return;
      }

      void run(messageId, conversationId, targetLang);
    },
    [aiStatus, consentKind, ops, run, statusKey],
  );

  return {
    enabled: aiStatus?.[statusKey].enabled ?? false,
    run,
    request,
  };
}
