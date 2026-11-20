import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MemberPageDto } from '@chat/contract/api/member';
import type { FriendsOnlineDto, PresenceDto } from '@chat/contract/api/presence';
import type {
  EditMessageRequest,
  MessageDto,
  MessagePageDto,
  PinnedMessageDto,
  SendMessageRequest,
} from '@chat/contract/api/message';
import type { UpdateConversationPreferencesRequest } from '@chat/contract/api/conversation';
import type {
  MediaUploadUrlRequest,
  MediaUploadUrlResponse,
  MediaViewUrlResponse,
} from '@chat/contract/api/media';
import type { SyncPageDto } from '@chat/contract/api/sync';
import type { AvatarUploadUrlRequest, AvatarUploadUrlResponse } from '@chat/contract/api/avatar';
import type {
  CreateGroupInviteRequest,
  CreatedGroupInviteDto,
  GroupInviteStateDto,
  JoinGroupResponse,
} from '@chat/contract/api/group-invite';
import type {
  MediaGalleryKind,
  MediaGalleryPageDto,
  MessageSearchPageDto,
} from '@chat/contract/api/conversation-browse';
import type {
  AskAiRequest,
  AskAiResponse,
  SummarizeConversationRequest,
  SummarizeConversationResponse,
  TranslateMessageRequest,
  TranslateMessageResponse,
} from '@chat/contract/api/ai';
import type { LinkPreviewResponse } from '@chat/contract/api/link-preview';
import type { PollDto } from '@chat/contract/api/poll';
import type { ApiResult } from '@web/api';

/**
 * What the chat screens need (ADR-007 §4) — built from `@chat/contract/api`
 * types, never hand-shaped, so a real implementation drifting from a mock's
 * shape fails to compile instead of failing at T5 when the mock comes off.
 *
 * Release #11 (T0b) adds every group, avatar and browse call at once, so the
 * C tickets that build those screens never edit this interface.
 */
export interface ChatService {
  /** `GET /api/v1/conversations` — every conversation the signed-in user belongs to (FR-2.2, FR-4.1). */
  listConversations(): Promise<ApiResult<readonly ConversationDto[]>>;

  /**
   * `GET /api/v1/conversations/:id/messages?before=<seq>&limit=<limit>` — reads
   * backwards from a cursor, `beforeSeq: null` for the newest page. Never an
   * offset (FR-3.2, NFR-2).
   */
  getMessages(
    conversationId: string,
    beforeSeq: number | null,
    limit: number,
  ): Promise<ApiResult<MessagePageDto>>;

  /**
   * `POST /api/v1/conversations` `{ kind: 'direct', userId }` — opens the
   * one direct conversation with `userId`, creating it the first time
   * (UC-01's precondition). Idempotent: the pair has one conversation ever.
   */
  openDirectConversation(userId: string): Promise<ApiResult<ConversationDto>>;

  /**
   * `GET /api/v1/sync?since=<seq>&limit=<limit>` — every message new or
   * changed after `since`, across every conversation the caller is in
   * (FR-9.3, D-19, D-119). A changed message comes back whole; replace by `id`.
   */
  sync(since: number, limit: number): Promise<ApiResult<SyncPageDto>>;

  /** `POST /api/v1/conversations/:id/messages` — idempotent on `clientMsgId` (FR-3.8). */
  sendMessage(conversationId: string, request: SendMessageRequest): Promise<ApiResult<MessageDto>>;

  /**
   * `PUT /api/v1/conversations/:id/messages/:messageId/reactions` — set the
   * caller's own reaction (FR-5.5). PUT, not POST: `(message_id, user_id)` is
   * the table's primary key, so a second call with a different `code` always
   * replaces the first rather than adding a second row (D-105) — the caller
   * shows this optimistically before awaiting it; see `MessageFooter`.
   */
  setReaction(conversationId: string, messageId: string, code: string): Promise<ApiResult<void>>;

  /** `DELETE .../reactions` — remove the caller's own reaction, if any. */
  removeReaction(conversationId: string, messageId: string): Promise<ApiResult<void>>;

  /**
   * `PATCH /api/v1/conversations/:id/messages/:messageId` — retract the
   * caller's own message (FR-5.6, UC-09). The server keeps the row and its
   * `seq`, clears the body, and returns the message with `retractedAt` set.
   * Sender only; anyone else gets 403.
   */
  retractMessage(conversationId: string, messageId: string): Promise<ApiResult<MessageDto>>;

  /**
   * `PATCH /api/v1/conversations/:id/messages/:messageId/body` — change the text
   * (and mentions) of a message the caller sent (FR-5.12). Not optimistic: the
   * server decides the window and the policy, and it answers the message as every
   * other client will now see it. 403 when the window has passed or the caller is
   * not the sender; 400 for a non-text or retracted message.
   */
  editMessage(
    conversationId: string,
    messageId: string,
    request: EditMessageRequest,
  ): Promise<ApiResult<MessageDto>>;

  // --- polls and link previews (FR-5.17 D-179, FR-5.16 D-178) ---

  /**
   * `PUT /api/v1/conversations/:id/messages/:messageId/poll/votes` — the caller's
   * **whole** choice (`[]` withdraws). 409 when the poll is closed. Answers the
   * poll as the caller sees it.
   */
  votePoll(
    conversationId: string,
    messageId: string,
    optionIds: readonly string[],
  ): Promise<ApiResult<PollDto>>;

  /** `POST .../messages/:messageId/poll/close` — the poll's creator only. */
  closePoll(conversationId: string, messageId: string): Promise<ApiResult<PollDto>>;

  /**
   * `POST /api/v1/link-preview` `{ url }` — the card for a link, or
   * `{ preview: null }` for every way a page can fail to yield one. Never an image.
   */
  getLinkPreview(url: string): Promise<ApiResult<LinkPreviewResponse>>;

  // --- release #6: media (ticket #45) ---

  /**
   * `POST /api/v1/conversations/:id/media/upload-url` — asks for a presigned
   * POST for a file about to be uploaded straight to S3, never through this
   * API (FR-5.2 … FR-5.4, NFR-8). The caller builds a `FormData` from
   * `fields` and posts it to `url` itself; bytes never pass through here.
   */
  getMediaUploadUrl(
    conversationId: string,
    request: MediaUploadUrlRequest,
  ): Promise<ApiResult<MediaUploadUrlResponse>>;

  /**
   * `GET /api/v1/conversations/:id/media/:key/view-url` — exchanges a stored
   * key for a CloudFront-signed viewing URL (D-50). Called when an attachment
   * actually renders, not when the message arrives — a viewing URL lives 1–2
   * hours and a message row is read for months (`MediaDto` carries a key,
   * never a URL, for exactly this reason).
   */
  getMediaViewUrl(conversationId: string, key: string): Promise<ApiResult<MediaViewUrlResponse>>;

  // --- release #7: read state (FR-3.7, FR-9.2) ---

  /**
   * `PUT /api/v1/conversations/:id/read` — moves the caller's read mark to
   * `seq`. A **high-water mark**: the caller sends the highest `seq` it has
   * seen, debounced, never one call per message. The server only ever moves
   * the mark forward, so a replayed or out-of-order call is harmless.
   */
  markRead(conversationId: string, seq: number): Promise<ApiResult<void>>;

  /**
   * `PUT /api/v1/conversations/:id/delivered` — this device has **stored**
   * everything up to `seq` (FR-3.7, D-165), the second tick under the sender's
   * newest message. Sent for conversations that are not open too, after a push
   * or a sync; debounced and only forward (`hooks/deliveryAck.ts`). Same
   * monotonic, idempotent guarantee as `markRead`; a read lifts it for free.
   */
  markDelivered(conversationId: string, seq: number): Promise<ApiResult<void>>;

  /**
   * `GET /api/v1/conversations/:id/members` — who is here and how far each
   * has read. "Seen by N" is a count over `lastReadSeq`, not a second table.
   *
   * Also how the client gets its **own** mark back after a reconnect rather
   * than assuming the gap was empty (FR-3.6).
   */
  listMembers(conversationId: string): Promise<ApiResult<MemberPageDto>>;

  // --- release #7: presence (FR-3.4, D-10) ---

  /**
   * `GET /api/v1/presence/:userId` — **pull, not push** (D-10): push
   * presence is N×M, and FR-3.4 only asks for accuracy within two minutes.
   * `online` is a verdict the server computes, never a raw timestamp the
   * client has to threshold itself.
   */
  getPresence(userId: string): Promise<ApiResult<PresenceDto>>;

  /**
   * `GET /api/v1/presence/friends` (FR-3.10, D-181) — which of the caller's own
   * friends are online. The initial state and the 60-second safety net of
   * `useFriendsOnline`; changes in between arrive as `PresenceFrame`s. Takes no
   * user id: the server reads the caller from the token.
   */
  getFriendsOnline(): Promise<ApiResult<FriendsOnlineDto>>;

  // --- release #11: groups (T0b seam for C1, C2; D-121) ---
  // Every group change below is also written as a `kind: 'system'` message in
  // the same transaction, so it reaches the thread through history / sync /
  // socket like any message. None of these return it: read it from there.

  /**
   * `POST /api/v1/conversations` `{ kind: 'group', name, memberIds }` (FR-2.1).
   * The caller becomes the owner; `memberIds` are the others.
   */
  createGroup(name: string, memberIds: readonly string[]): Promise<ApiResult<ConversationDto>>;

  /**
   * `POST /api/v1/conversations/:id/members` `{ userId }` — owner only (FR-2.3).
   * One user per call: the wire takes one (`AddMemberRequest`), so a picker
   * that adds several calls this once per person.
   */
  addMember(conversationId: string, userId: string): Promise<ApiResult<void>>;

  /** `DELETE /api/v1/conversations/:id/members/:userId` — owner only, someone else (FR-2.4). */
  removeMember(conversationId: string, userId: string): Promise<ApiResult<void>>;

  /**
   * `DELETE /api/v1/conversations/:id/members/<me>` — the same route with the
   * caller's own id is leaving (FR-2.5). An owner must `transferOwner` first,
   * or the server answers 409/403.
   */
  leaveConversation(conversationId: string): Promise<ApiResult<void>>;

  /** `PATCH /api/v1/conversations/:id` `{ name }` — owner only (FR-2.6). */
  renameGroup(conversationId: string, name: string): Promise<ApiResult<void>>;

  /** `POST /api/v1/conversations/:id/owner` `{ userId }` — current owner only (FR-2.5, FR-2.7). */
  transferOwner(conversationId: string, userId: string): Promise<ApiResult<void>>;

  /**
   * `POST /api/v1/conversations/:id/avatar/upload-url` — owner only (D-122).
   * Upload with `uploadToPresignedPost` (`@web/shared/upload`), then call
   * `setGroupAvatar(conversationId, response.key)`.
   */
  getGroupAvatarUploadUrl(
    conversationId: string,
    request: AvatarUploadUrlRequest,
  ): Promise<ApiResult<AvatarUploadUrlResponse>>;

  /** `PATCH /api/v1/conversations/:id` `{ avatarKey }` — the key from the upload-url answer, once uploaded. */
  setGroupAvatar(conversationId: string, avatarKey: string): Promise<ApiResult<void>>;

  // --- F2 (FR-2.12, D-176): a group's invite link ---

  /**
   * `GET /api/v1/conversations/:id/invite` — owner only. The current link's terms and use
   * count, **never its token** (the server keeps only a hash); `invite: null` when there is none.
   */
  getGroupInvite(conversationId: string): Promise<ApiResult<GroupInviteStateDto>>;

  /**
   * `POST /api/v1/conversations/:id/invite` — owner only. Makes the link or **regenerates** it
   * (the old one stops at once). The token is in this answer and nowhere else, ever: show it now.
   * 429 when asked too often.
   */
  createGroupInvite(
    conversationId: string,
    request?: CreateGroupInviteRequest,
  ): Promise<ApiResult<CreatedGroupInviteDto>>;

  /** `DELETE /api/v1/conversations/:id/invite` — owner only; idempotent; nobody is removed. */
  revokeGroupInvite(conversationId: string): Promise<ApiResult<void>>;

  /**
   * `POST /api/v1/conversations/join/:token` — join with the link. Already a member: `joined:
   * false`. **One 404 for every link that cannot be used**; 403 `REMOVED_FROM_GROUP` for someone
   * the owner removed; 429 when tried too often.
   */
  joinGroupByInvite(token: string): Promise<ApiResult<JoinGroupResponse>>;

  // --- release #11: looking back (T0b seam for C4; D-123) ---

  /**
   * `GET /api/v1/conversations/:id/media?kind=&before=&limit=` — shared media,
   * newest first, cursor by `seq` (`beforeSeq: null` for the newest page).
   */
  getMediaGallery(
    conversationId: string,
    kind: MediaGalleryKind,
    beforeSeq: number | null,
    limit: number,
  ): Promise<ApiResult<MediaGalleryPageDto>>;

  /**
   * `GET /api/v1/conversations/:id/messages/search?q=&before=&limit=` —
   * accent-insensitive, newest first, cursor by `seq`.
   */
  searchMessages(
    conversationId: string,
    query: string,
    beforeSeq: number | null,
    limit: number,
  ): Promise<ApiResult<MessageSearchPageDto>>;

  /** `GET /api/v1/conversations?commonWith=<userId>` — groups the caller and `userId` are both in now. */
  listConversationsInCommonWith(userId: string): Promise<ApiResult<readonly ConversationDto[]>>;

  // --- chat extras: forward, pin a message, pin/mute a conversation (D-144) ---

  /**
   * `POST /api/v1/conversations/:id/messages/:messageId/forward` — copies the
   * message into `targetConversationId` as a new message from the caller
   * (FR-5.10). `clientMsgId` is the new message's: a retried forward is
   * idempotent like a send.
   */
  forwardMessage(
    conversationId: string,
    messageId: string,
    targetConversationId: string,
    clientMsgId: string,
  ): Promise<ApiResult<MessageDto>>;

  /** `GET /api/v1/conversations/:id/pin` — the message pinned in this thread, or `{ message: null }` (FR-5.11). */
  getPinnedMessage(conversationId: string): Promise<ApiResult<PinnedMessageDto>>;

  /** `PUT /api/v1/conversations/:id/pin` `{ messageId }` — any member; replaces the current pin. */
  pinMessage(conversationId: string, messageId: string): Promise<ApiResult<void>>;

  /** `DELETE /api/v1/conversations/:id/pin` — any member; fine when nothing is pinned. */
  unpinMessage(conversationId: string): Promise<ApiResult<void>>;

  /**
   * `PUT /api/v1/conversations/:id/preferences` — the caller's own pin and/or
   * mute of this conversation (FR-2.8). 409 past the pin limit. The list is
   * re-read afterwards: the server owns the order.
   */
  setConversationPreferences(
    conversationId: string,
    change: UpdateConversationPreferencesRequest,
  ): Promise<ApiResult<void>>;

  /**
   * `DELETE /api/v1/conversations/:id` — delete the conversation from the
   * caller's own list (BUG-010). Idempotent; the other members and the group
   * membership are untouched. The list is re-read afterwards: the server owns it.
   */
  deleteConversation(conversationId: string): Promise<ApiResult<void>>;

  // --- E18: Summarize & translate on demand (FR-10, D-143) ---

  /** `POST /api/v1/ai/translate` — translates one live text message on demand (FR-10.2). */
  translateMessage(request: TranslateMessageRequest): Promise<ApiResult<TranslateMessageResponse>>;

  /** `POST /api/v1/ai/summarize` — summarizes messages within `[fromSeq, toSeq]` (FR-10.3). */
  summarizeConversation(
    request: SummarizeConversationRequest,
  ): Promise<ApiResult<SummarizeConversationResponse>>;

  /** `POST /api/v1/ai/ask` — answers an `@ottAI` mention message with conversation context (FR-10.4). */
  askAi(request: AskAiRequest): Promise<ApiResult<AskAiResponse>>;
}
