import type { MessageDto } from '@chat/contract/api/message';

/**
 * A message the client has drawn before the server has acknowledged it
 * (`requirements.md` UC step 2 — ⏳ sending). It has no `id` and no `seq` yet;
 * `clientMsgId` is the only thing that lets the client recognise it again once
 * the server responds (FR-3.8).
 */
export interface PendingMessage {
  readonly status: 'pending';
  readonly clientMsgId: string;
  readonly conversationId: string;
  readonly senderId: string;
  readonly kind: MessageDto['kind'];
  readonly body: string;
  readonly createdAt: string;
}

/** A message the server has stored and assigned a `seq` to — from history, an ack, or (release #4) the socket. */
export type SentMessage = MessageDto & { readonly status: 'sent' };

/**
 * What the conversation view renders. A `ChatMessage` is `pending` until the
 * server's response for that `clientMsgId` arrives, then it is `sent` — see
 * `merge` in `./merge.ts`, the one function that decides which of these a given
 * `clientMsgId` currently is.
 */
export type ChatMessage = PendingMessage | SentMessage;
