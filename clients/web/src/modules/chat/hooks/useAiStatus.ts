import { useCallback, useContext } from 'react';
import { QueryClient, QueryClientContext, useQuery } from '@tanstack/react-query';
import { AI_PRIVACY_NOTICE_VERSION } from '@ai/contract/api/ai';
import type { AiStatusResponse, RecordConsentResponse } from '@ai/contract/api/ai';
import type { ApiResult } from '@web/api';
import { useAuthContext } from '@web/modules/auth';
import { createAiService } from '@web/modules/chat/services';

export function aiStatusQueryKey(userId: string) {
  return ['ai', 'status', userId] as const;
}

type InteractiveAiFeature = 'summarize' | 'translate' | 'smart_reply';
const INTERACTIVE_AI_FEATURES: readonly InteractiveAiFeature[] = ['summarize', 'translate', 'smart_reply'];

function statusKeyForFeature(feature: InteractiveAiFeature): 'summarize' | 'translate' | 'smartReply' {
  return feature === 'smart_reply' ? 'smartReply' : feature;
}

const FALLBACK_QUERY_CLIENT = new QueryClient();

/**
 * Fetches AI feature availability (`summarize`, `translate`, `smartReply`) and privacy consent
 * status from `services/ai` (`GET /api/v1/ai/status`, `D-142`, `D-143`, `D-156`).
 * Intentionally omitted from `PERSISTED_QUERY_ROOTS` so consent/feature state
 * always reflects live backend kill switches.
 */
export function useAiStatus() {
  const auth = useAuthContext();
  const providedClient = useContext(QueryClientContext);
  const queryClient = providedClient ?? FALLBACK_QUERY_CLIENT;
  const userId = auth.status === 'signedIn' ? auth.user.id : null;

  const query = useQuery<AiStatusResponse>(
    {
      queryKey: aiStatusQueryKey(userId ?? ''),
      enabled: providedClient !== undefined && userId !== null,
      staleTime: 60_000,
      retry: false,
      queryFn: async () => {
        if (userId === null) {
          throw new Error('useAiStatus requires a signed-in user');
        }
        const aiService = createAiService(userId);
        const result = await aiService.getStatus();
        if (!result.ok) throw result.error;
        return result.value;
      },
    },
    queryClient,
  );

  const acceptConsent = useCallback(
    async (feature: InteractiveAiFeature): Promise<ApiResult<RecordConsentResponse>> => {
      if (userId === null) {
        return { ok: false, error: { code: 'UNAUTHORIZED', message: 'not signed in', status: 401 } };
      }
      const aiService = createAiService(userId);
      const noticeVersion = query.data?.noticeVersion ?? AI_PRIVACY_NOTICE_VERSION;
      const otherFeatures = INTERACTIVE_AI_FEATURES.filter((candidate) => candidate !== feature);

      const [primaryResult, ...initialSiblingResults] = await Promise.all([
        aiService.recordConsent({
          feature,
          noticeVersion,
          consented: true,
        }),
        ...otherFeatures.map((sibling) =>
          aiService.recordConsent({
            feature: sibling,
            noticeVersion,
            consented: true,
          }),
        ),
      ]);

      const siblingEntries = await Promise.all(
        otherFeatures.map(async (sibling, idx) => {
          const initial = initialSiblingResults[idx]!;
          if (primaryResult.ok && !initial.ok) {
            const retried = await aiService.recordConsent({
              feature: sibling,
              noticeVersion,
              consented: true,
            });
            return [sibling, retried] as const;
          }
          return [sibling, initial] as const;
        }),
      );

      const resultsByFeature: ReadonlyArray<
        readonly [InteractiveAiFeature, ApiResult<RecordConsentResponse>]
      > = [[feature, primaryResult], ...siblingEntries];
      const anySucceeded = resultsByFeature.some(([, res]) => res.ok);

      if (anySucceeded) {
        const firstOk = resultsByFeature.find(([, res]) => res.ok)?.[1];
        const resolvedNoticeVersion = firstOk?.ok ? firstOk.value.noticeVersion : noticeVersion;

        queryClient.setQueryData<AiStatusResponse>(aiStatusQueryKey(userId), (prev) => {
          const base: AiStatusResponse = prev ?? {
            summarize: { enabled: true, hasConsent: false },
            translate: { enabled: true, hasConsent: false },
            smartReply: { enabled: true, hasConsent: false },
            noticeVersion,
          };
          const next: AiStatusResponse = {
            ...base,
            noticeVersion: resolvedNoticeVersion,
          };
          let updated = next;
          for (const [feat, res] of resultsByFeature) {
            if (!res.ok) continue;
            const key = statusKeyForFeature(feat);
            updated = {
              ...updated,
              [key]: { ...updated[key], hasConsent: true },
            };
          }
          return updated;
        });
      }

      void queryClient.invalidateQueries({ queryKey: aiStatusQueryKey(userId) });
      return primaryResult;
    },
    [query.data?.noticeVersion, queryClient, userId],
  );

  const invalidateStatus = useCallback(() => {
    if (userId === null) return;
    void queryClient.invalidateQueries({ queryKey: aiStatusQueryKey(userId) });
  }, [queryClient, userId]);

  return {
    status: query.data,
    isLoading: query.isLoading,
    acceptConsent,
    invalidateStatus,
  };
}
