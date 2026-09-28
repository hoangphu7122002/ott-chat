import { apiCall, httpClient } from '@web/api';
import type { MemberPageDto } from '@chat/contract/api/member';
import type { PresenceDto } from '@chat/contract/api/presence';
import type { ConversationDto, CreateConversationRequest } from '@chat/contract/api/conversation';
import type { MessageDto, MessagePageDto, SetReactionRequest } from '@chat/contract/api/message';
import type {
  MediaUploadUrlRequest,
  MediaUploadUrlResponse,
  MediaViewUrlResponse,
} from '@chat/contract/api/media';
import type { SyncPageDto } from '@chat/contract/api/sync';
import type { ChatService } from './chatService';

/**
 * The real `ChatService` (ADR-007 §4) — `httpClient` already attaches the
 * token and maps the error envelope (D-97), so this is translate-the-call and
 * nothing else. `USE_MOCK_CHAT=false` is what switches this in.
 *
 * Every call names its response type explicitly. Axios's own generic defaults
 * to `any`, and `any` unifies with whatever `ChatService` declares with zero
 * structural check — leave the type argument off and a real response
 * drifting from `@chat/contract/api` would still compile clean, which is
 * exactly the compile-time guard ADR-007 §4 claims for this seam.
 */
export function createRealChatService(): ChatService {
  return {
    listConversations: () => apiCall(() => httpClient.get<readonly ConversationDto[]>('/conversations')),

    getMessages: (conversationId, beforeSeq, limit) =>
      apiCall(() =>
        httpClient.get<MessagePageDto>(`/conversations/${conversationId}/messages`, {
          params: { before: beforeSeq ?? undefined, limit },
        }),
      ),

    sync: (since, limit) => apiCall(() => httpClient.get<SyncPageDto>('/sync', { params: { since, limit } })),

    openDirectConversation: (userId) =>
      apiCall(() =>
        httpClient.post<ConversationDto>('/conversations', {
          kind: 'direct',
          userId,
        } satisfies CreateConversationRequest),
      ),

    sendMessage: (conversationId, request) =>
      apiCall(() => httpClient.post<MessageDto>(`/conversations/${conversationId}/messages`, request)),

    // The body is built **as `SetReactionRequest`**, not as a bare object
    // literal (D-68, AGENTS rule 14). Until T9 that literal said `{ code }`
    // while the service's zod schema said `{ reaction }`, and nothing in the
    // repo could see the disagreement: the read path was fine, so reactions
    // already in the database rendered, and every write since release #7
    // answered 400 behind an optimistic pill that reverted ~100ms later.
    // Naming the contract type is what makes a rename fail to compile here
    // and in `translate/request.ts` at the same time.
    // The code goes out exactly as the picker names it. T9 used to translate
    // `haha` to `laugh` here, because the domain's vocabulary said `laugh`;
    // main fixed the same defect from the other end (`6b46018`), moving the
    // domain to `haha` as FR-6.5 names it, with a forward-only migration that
    // renamed the rows already written. The requirement and the button agree
    // now, so there is nothing to translate — and a translation still sitting
    // here would send `laugh`, which the domain no longer accepts.
    setReaction: (conversationId, messageId, code) =>
      apiCall(() => {
        const request: SetReactionRequest = { code };
        return httpClient.put<void>(
          `/conversations/${conversationId}/messages/${messageId}/reactions`,
          request,
        );
      }),

    removeReaction: (conversationId, messageId) =>
      apiCall(() =>
        httpClient.delete<void>(`/conversations/${conversationId}/messages/${messageId}/reactions`),
      ),

    // A user retraction carries no body: only moderation gives a reason (FR-7.2).
    retractMessage: (conversationId, messageId) =>
      apiCall(() =>
        httpClient.patch<MessageDto>(`/conversations/${conversationId}/messages/${messageId}`, {}),
      ),

    // --- release #6: media (ticket #45) ---

    getMediaUploadUrl: (conversationId, request: MediaUploadUrlRequest) =>
      apiCall(() =>
        httpClient.post<MediaUploadUrlResponse>(`/conversations/${conversationId}/media/upload-url`, request),
      ),

    // `key` is `uploads/<userId>/<uuid>` (mediaKeyPrefix) — it contains a `/`,
    // and a path segment cannot: API Gateway decodes `%2F` in the raw path
    // before the router ever sees it, so an encoded segment still 404s (#55).
    // A query value is opaque to routing, so the key travels as `?key=`.
    getMediaViewUrl: (conversationId, key) =>
      apiCall(() =>
        httpClient.get<MediaViewUrlResponse>(`/conversations/${conversationId}/media/view-url`, {
          params: { key },
        }),
      ),

    // --- release #7: read state (FR-3.7, FR-9.2) ---

    markRead: (conversationId, seq) =>
      apiCall(() => httpClient.put<void>(`/conversations/${conversationId}/read`, { seq })),

    listMembers: (conversationId) =>
      apiCall(() => httpClient.get<MemberPageDto>(`/conversations/${conversationId}/members`)),

    // --- release #7: presence (FR-3.4, D-10) ---

    // Not conversation-scoped: presence is a property of a person, not of a
    // room they happen to be in.
    getPresence: (userId) => apiCall(() => httpClient.get<PresenceDto>(`/presence/${userId}`)),
  };
}
