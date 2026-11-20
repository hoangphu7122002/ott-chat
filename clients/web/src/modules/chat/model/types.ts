import type { MediaDto, MessageDto, ReplyToDto, SendMessageRequest } from '@chat/contract/api/message';
import type { CreatePollRequest } from '@chat/contract/api/poll';

/**
 * A message the client has drawn before the server has acknowledged it —
 * `requirements.md` UC step 2 and FR-3.7's status list both call this
 * "sending". It has no `id` and no `seq` yet; `clientMsgId` is the only thing
 * that lets the client recognise it again once the server responds (FR-3.8).
 */
export interface SendingMessage {
  readonly status: 'sending';
  readonly clientMsgId: string;
  readonly conversationId: string;
  readonly senderId: string;
  readonly kind: MessageDto['kind'];
  readonly body: string;
  readonly createdAt: string;
  /** FR-5.7 — the pointer of a reply, so its quote draws before the server answers (the thread resolves it). */
  readonly replyTo?: ReplyToDto;
  /**
   * FR-5.14: the `media` block of an attachment message this client is sending (a voice message's
   * waveform and length), so its bubble can draw before the server answers. Only voice reads it.
   */
  readonly media?: MediaDto;
  /** FR-5.17: the options of a poll this client is sending, so its bubble can draw before the server answers. */
  readonly poll?: CreatePollRequest;
  /**
   * E06 (FR-11.1): the server said "too many requests" and this message is waiting
   * to go again by itself. Same message, same `clientMsgId` — the bubble only says
   * "Retrying…" instead of "Sending…". Absent on every other message.
   */
  readonly retrying?: true;
  /**
   * BUG-013: the send stopped and can be tried again. Carries the request Retry
   * resends (same `clientMsgId`, FR-3.8). Unlike every other `sending` copy this
   * one survives a reload, and comes back still failed: only a tap on Retry
   * sends it again (`model/failed-send.ts`).
   */
  readonly failed?: { readonly request: SendMessageRequest };
}

/** A `sending` message that failed and is waiting for Retry — see `SendingMessage.failed`. */
export type FailedSendMessage = SendingMessage & {
  readonly failed: { readonly request: SendMessageRequest };
};

/** A message the server has stored and assigned a `seq` to — from history, an ack, or (release #4) the socket. */
export type SentMessage = MessageDto & { readonly status: 'sent' };

/**
 * What the conversation view renders. A `ChatMessage` is `sending` until the
 * server's response for that `clientMsgId` arrives, then it is `sent` — see
 * `merge` in `./merge.ts`, the one function that decides which of these a given
 * `clientMsgId` currently is.
 */
export type ChatMessage = SendingMessage | SentMessage;
