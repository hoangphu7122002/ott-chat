/** What crosses the wire — never the domain shape itself (rule: hand-written client types). */
export interface MessageDto {
  readonly id: string;
  readonly conversationId: string;
  readonly senderId: string;
  readonly kind: 'text' | 'image' | 'video' | 'document';
  readonly body: string;
  readonly clientMsgId: string;
  readonly seq: number;
  readonly createdAt: string;
}

/**
 * `GET /api/v1/conversations/:id/messages?before=<seq>&limit=50` (FR-3.2).
 * `nextBeforeSeq` is the cursor for the next page — `null` once there is no
 * more history. Never an offset (NFR-2).
 */
export interface MessagePageDto {
  readonly items: readonly MessageDto[];
  readonly nextBeforeSeq: number | null;
}

/** `POST /api/v1/conversations/:id/messages` — `clientMsgId` makes a retry idempotent (FR-3.8). */
export interface SendMessageRequest {
  readonly kind: 'text' | 'image' | 'video' | 'document';
  readonly body: string;
  readonly clientMsgId: string;
}
