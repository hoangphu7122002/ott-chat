import { apiCall, httpClient } from '@web/api';
import type { ChatService } from './chatService';

/**
 * The real `ChatService` (ADR-007 §4) — `httpClient` already attaches the
 * token and maps the error envelope (D-97), so this is translate-the-call and
 * nothing else. `USE_MOCK_CHAT=false` is what switches this in.
 */
export function createRealChatService(): ChatService {
  return {
    listConversations: () => apiCall(() => httpClient.get('/conversations')),

    getMessages: (conversationId, beforeSeq, limit) =>
      apiCall(() =>
        httpClient.get(`/conversations/${conversationId}/messages`, {
          params: { before: beforeSeq ?? undefined, limit },
        }),
      ),

    sendMessage: (conversationId, request) =>
      apiCall(() => httpClient.post(`/conversations/${conversationId}/messages`, request)),
  };
}
