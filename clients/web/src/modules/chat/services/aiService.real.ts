import { apiCall, httpClient } from '@web/api';
import type { AiStatusResponse, RecordConsentResponse } from '@ai/contract/api/ai';
import type { AiService, ClientConsentRequest } from './aiService';

export function createRealAiService(): AiService {
  return {
    getStatus: () => apiCall(() => httpClient.get<AiStatusResponse>('/ai/status')),

    recordConsent: ({ feature, noticeVersion, consented, provider }) =>
      apiCall(() =>
        httpClient.post<RecordConsentResponse>('/ai/consent', {
          feature,
          ...(provider !== undefined ? { provider } : {}),
          noticeVersion,
          consented,
        } satisfies ClientConsentRequest),
      ),
  };
}
