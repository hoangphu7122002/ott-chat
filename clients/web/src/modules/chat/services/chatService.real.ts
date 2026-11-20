import { apiCall, httpClient } from '@web/api';
import type { MemberPageDto } from '@chat/contract/api/member';
import type { FriendsOnlineDto, PresenceDto } from '@chat/contract/api/presence';
import type {
  ConversationDto,
  CreateConversationRequest,
  TransferOwnershipRequest,
  UpdateConversationPreferencesRequest,
  UpdateGroupRequest,
} from '@chat/contract/api/conversation';
import type { AddMemberRequest } from '@chat/contract/api/member';
import type { AvatarUploadUrlResponse } from '@chat/contract/api/avatar';
import type {
  CreateGroupInviteRequest,
  CreatedGroupInviteDto,
  GroupInviteStateDto,
  JoinGroupResponse,
} from '@chat/contract/api/group-invite';
import { COMMON_WITH_QUERY_PARAM } from '@chat/contract/api/conversation-browse';
import type { MediaGalleryPageDto, MessageSearchPageDto } from '@chat/contract/api/conversation-browse';
import type {
  ForwardMessageRequest,
  MessageDto,
  MessagePageDto,
  PinMessageRequest,
  PinnedMessageDto,
  SetReactionRequest,
} from '@chat/contract/api/message';
import type {
  MediaUploadUrlRequest,
  MediaUploadUrlResponse,
  MediaViewUrlResponse,
} from '@chat/contract/api/media';
import type { LinkPreviewRequest, LinkPreviewResponse } from '@chat/contract/api/link-preview';
import type { PollDto, VotePollRequest } from '@chat/contract/api/poll';
import type { SyncPageDto } from '@chat/contract/api/sync';
import type {
  AskAiRequest,
  AskAiResponse,
  SummarizeConversationRequest,
  SummarizeConversationResponse,
  TranslateMessageRequest,
  TranslateMessageResponse,
} from '@chat/contract/api/ai';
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
 *
 * `currentUserId` is used by `leaveConversation` alone: leaving is
 * `DELETE .../members/<own id>`, and the path has to name that id.
 */
export function createRealChatService(currentUserId: string): ChatService {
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

    // FR-5.12 — its own path under the message: `PATCH …/messages/:messageId` is retraction.
    editMessage: (conversationId, messageId, request) =>
      apiCall(() =>
        httpClient.patch<MessageDto>(`/conversations/${conversationId}/messages/${messageId}/body`, request),
      ),

    // FR-5.17 — typed as the contract's request, like `setReaction` above.
    votePoll: (conversationId, messageId, optionIds) =>
      apiCall(() => {
        const request: VotePollRequest = { optionIds };
        return httpClient.put<PollDto>(
          `/conversations/${conversationId}/messages/${messageId}/poll/votes`,
          request,
        );
      }),

    closePoll: (conversationId, messageId) =>
      apiCall(() =>
        httpClient.post<PollDto>(`/conversations/${conversationId}/messages/${messageId}/poll/close`, {}),
      ),

    getLinkPreview: (url) =>
      apiCall(() => {
        const request: LinkPreviewRequest = { url };
        return httpClient.post<LinkPreviewResponse>('/link-preview', request);
      }),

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

    markDelivered: (conversationId, seq) =>
      apiCall(() => httpClient.put<void>(`/conversations/${conversationId}/delivered`, { seq })),

    listMembers: (conversationId) =>
      apiCall(() => httpClient.get<MemberPageDto>(`/conversations/${conversationId}/members`)),

    // --- release #7: presence (FR-3.4, D-10) ---

    // Not conversation-scoped: presence is a property of a person, not of a
    // room they happen to be in.
    getPresence: (userId) => apiCall(() => httpClient.get<PresenceDto>(`/presence/${userId}`)),

    // FR-3.10, D-181 — the caller's own online friends; no id, the server reads the token.
    getFriendsOnline: () => apiCall(() => httpClient.get<FriendsOnlineDto>('/presence/friends')),

    // --- release #11: groups (D-121) ---
    // Bodies are built as the contract types (`satisfies`), never bare
    // literals — the reaction lesson in `setReaction` above.

    createGroup: (name, memberIds) =>
      apiCall(() =>
        httpClient.post<ConversationDto>('/conversations', {
          kind: 'group',
          name,
          memberIds,
        } satisfies CreateConversationRequest),
      ),

    // The server answers `{ userId }`, which no contract type names; the
    // caller already knows it, so the body is not read.
    addMember: (conversationId, userId) =>
      apiCall(() =>
        httpClient.post<void>(`/conversations/${conversationId}/members`, {
          userId,
        } satisfies AddMemberRequest),
      ),

    removeMember: (conversationId, userId) =>
      apiCall(() => httpClient.delete<void>(`/conversations/${conversationId}/members/${userId}`)),

    leaveConversation: (conversationId) =>
      apiCall(() => httpClient.delete<void>(`/conversations/${conversationId}/members/${currentUserId}`)),

    renameGroup: (conversationId, name) =>
      apiCall(() =>
        httpClient.patch<void>(`/conversations/${conversationId}`, { name } satisfies UpdateGroupRequest),
      ),

    transferOwner: (conversationId, userId) =>
      apiCall(() =>
        httpClient.post<void>(`/conversations/${conversationId}/owner`, {
          userId,
        } satisfies TransferOwnershipRequest),
      ),

    getGroupInvite: (conversationId) =>
      apiCall(() => httpClient.get<GroupInviteStateDto>(`/conversations/${conversationId}/invite`)),

    createGroupInvite: (conversationId, request = {}) =>
      apiCall(() =>
        httpClient.post<CreatedGroupInviteDto>(
          `/conversations/${conversationId}/invite`,
          request satisfies CreateGroupInviteRequest,
        ),
      ),

    revokeGroupInvite: (conversationId) =>
      apiCall(() => httpClient.delete<void>(`/conversations/${conversationId}/invite`)),

    // The token is URL-safe by construction; the encode only keeps a pasted oddity from
    // changing the path. The server answers any bad token with the same 404.
    joinGroupByInvite: (token) =>
      apiCall(() => httpClient.post<JoinGroupResponse>(`/conversations/join/${encodeURIComponent(token)}`)),

    getGroupAvatarUploadUrl: (conversationId, request) =>
      apiCall(() =>
        httpClient.post<AvatarUploadUrlResponse>(
          `/conversations/${conversationId}/avatar/upload-url`,
          request,
        ),
      ),

    setGroupAvatar: (conversationId, avatarKey) =>
      apiCall(() =>
        httpClient.patch<void>(`/conversations/${conversationId}`, {
          avatarKey,
        } satisfies UpdateGroupRequest),
      ),

    // --- release #11: looking back (D-123) ---

    getMediaGallery: (conversationId, kind, beforeSeq, limit) =>
      apiCall(() =>
        httpClient.get<MediaGalleryPageDto>(`/conversations/${conversationId}/media`, {
          params: { kind, before: beforeSeq ?? undefined, limit },
        }),
      ),

    searchMessages: (conversationId, query, beforeSeq, limit) =>
      apiCall(() =>
        httpClient.get<MessageSearchPageDto>(`/conversations/${conversationId}/messages/search`, {
          params: { q: query, before: beforeSeq ?? undefined, limit },
        }),
      ),

    listConversationsInCommonWith: (userId) =>
      apiCall(() =>
        httpClient.get<readonly ConversationDto[]>('/conversations', {
          params: { [COMMON_WITH_QUERY_PARAM]: userId },
        }),
      ),

    // --- chat extras (D-144). Bodies are built as the contract types, like every call above. ---

    forwardMessage: (conversationId, messageId, targetConversationId, clientMsgId) =>
      apiCall(() =>
        httpClient.post<MessageDto>(`/conversations/${conversationId}/messages/${messageId}/forward`, {
          targetConversationId,
          clientMsgId,
        } satisfies ForwardMessageRequest),
      ),

    getPinnedMessage: (conversationId) =>
      apiCall(() => httpClient.get<PinnedMessageDto>(`/conversations/${conversationId}/pin`)),

    pinMessage: (conversationId, messageId) =>
      apiCall(() =>
        httpClient.put<void>(`/conversations/${conversationId}/pin`, {
          messageId,
        } satisfies PinMessageRequest),
      ),

    unpinMessage: (conversationId) =>
      apiCall(() => httpClient.delete<void>(`/conversations/${conversationId}/pin`)),

    setConversationPreferences: (conversationId, change) =>
      apiCall(() =>
        httpClient.put<void>(
          `/conversations/${conversationId}/preferences`,
          change satisfies UpdateConversationPreferencesRequest,
        ),
      ),

    deleteConversation: (conversationId) =>
      apiCall(() => httpClient.delete<void>(`/conversations/${conversationId}`)),

    // --- E18: Summarize & translate on demand (D-143) ---

    translateMessage: (request) =>
      apiCall(() =>
        httpClient.post<TranslateMessageResponse>('/ai/translate', request satisfies TranslateMessageRequest),
      ),

    summarizeConversation: (request) =>
      apiCall(() =>
        httpClient.post<SummarizeConversationResponse>(
          '/ai/summarize',
          request satisfies SummarizeConversationRequest,
        ),
      ),

    // --- FR-10.4: @ottAI contextual mention (D-156) ---

    askAi: (request) =>
      apiCall(() => httpClient.post<AskAiResponse>('/ai/ask', request satisfies AskAiRequest)),
  };
}
