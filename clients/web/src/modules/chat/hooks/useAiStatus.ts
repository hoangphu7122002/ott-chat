import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AI_PRIVACY_NOTICE_VERSION } from '@ai/contract/api/ai';
import type { AiStatusResponse, RecordConsentResponse } from '@ai/contract/api/ai';
import type { ApiResult } from '@web/api';
import { useAuthContext } from '@web/modules/auth';
import { createAiService } from '@web/modules/chat/services';

export function aiStatusQueryKey(userId: string) {
  return ['ai', 'status', userId] as const;
}

/**
 * Fetches AI feature availability (`summarize`, `translate`) and privacy consent
 * status from `services/ai` (`GET /api/v1/ai/status`, `D-142`, `D-143`).
 * Intentionally omitted from `PERSISTED_QUERY_ROOTS` so consent/feature state
 * always reflects live backend kill switches.
 */
export function useAiStatus() {
  const auth = useAuthContext();
  const queryClient = useQueryClient();
  const userId = auth.status === 'signedIn' ? auth.user.id : null;

  const query = useQuery<AiStatusResponse>({
    queryKey: aiStatusQueryKey(userId ?? ''),
    enabled: userId !== null,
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
  });

  const acceptConsent = useCallback(
    async (feature: 'summarize' | 'translate'): Promise<ApiResult<RecordConsentResponse>> => {
      if (userId === null) {
        return { ok: false, error: { code: 'UNAUTHORIZED', message: 'not signed in', status: 401 } };
      }
      const aiService = createAiService(userId);
      const noticeVersion = query.data?.noticeVersion ?? AI_PRIVACY_NOTICE_VERSION;
      const otherFeature = feature === 'translate' ? 'summarize' : 'translate';
      const [result, siblingResult] = await Promise.all([
        aiService.recordConsent({
          feature,
          noticeVersion,
          consented: true,
        }),
        aiService.recordConsent({
          feature: otherFeature,
          noticeVersion,
          consented: true,
        }),
      ]);

      let finalSiblingResult = siblingResult;
      if (result.ok && !finalSiblingResult.ok) {
        finalSiblingResult = await aiService.recordConsent({
          feature: otherFeature,
          noticeVersion,
          consented: true,
        });
      }

      if (result.ok || finalSiblingResult.ok) {
        const resolvedNoticeVersion = result.ok
          ? result.value.noticeVersion
          : finalSiblingResult.ok
            ? finalSiblingResult.value.noticeVersion
            : noticeVersion;
        queryClient.setQueryData<AiStatusResponse>(aiStatusQueryKey(userId), (prev) => {
          const base: AiStatusResponse = prev ?? {
            summarize: { enabled: true, hasConsent: false },
            translate: { enabled: true, hasConsent: false },
            noticeVersion,
          };
          return {
            ...base,
            noticeVersion: resolvedNoticeVersion,
            ...(result.ok ? { [feature]: { ...base[feature], hasConsent: true } } : {}),
            ...(finalSiblingResult.ok ? { [otherFeature]: { ...base[otherFeature], hasConsent: true } } : {}),
          };
        });
      }
      void queryClient.invalidateQueries({ queryKey: aiStatusQueryKey(userId) });
      return result;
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
