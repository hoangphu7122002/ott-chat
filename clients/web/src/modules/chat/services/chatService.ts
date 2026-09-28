import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MemberPageDto } from '@chat/contract/api/member';
import type { PresenceDto } from '@chat/contract/api/presence';
import type { MessageDto, MessagePageDto, SendMessageRequest } from '@chat/contract/api/message';
import type {
  MediaUploadUrlRequest,
  MediaUploadUrlResponse,
  MediaViewUrlResponse,
} from '@chat/contract/api/media';
import type { SyncPageDto } from '@chat/contract/api/sync';
import type { ApiResult } from '@web/api';

/**
 * What the chat screens need (ADR-007 §4) — built from `@chat/contract/api`
 * types, never hand-shaped, so a real implementation drifting from a mock's
 * shape fails to compile instead of failing at T5 when the mock comes off.
 *
 * Deliberately narrow: only the three calls the conversation-list and
 * message-view screens make. Membership/ownership endpoints belong to
 * whichever ticket builds a screen that needs them.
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
}
