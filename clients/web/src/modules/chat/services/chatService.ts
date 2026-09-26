import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MessageDto, MessagePageDto, SendMessageRequest } from '@chat/contract/api/message';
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
}
