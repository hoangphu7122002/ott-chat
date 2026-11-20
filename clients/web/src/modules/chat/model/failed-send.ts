import type { MediaDto, SendMessageRequest } from '@chat/contract/api/message';
import type { CreatePollRequest } from '@chat/contract/api/poll';
import { pointerTo } from './reply-quote';
import type { ChatMessage, FailedSendMessage, SendingMessage } from './types';

/**
 * A send that failed and can be tried again, kept across a reload (BUG-013).
 *
 * A `sending` message belongs to one tab's in-flight request, so it is never
 * persisted (`ClientStorage`): a reload would resurrect a send nobody is
 * retrying and draw it as "Sending…" for good. A **failed** one is different —
 * the request stopped, the person was told, and they may still tap Retry — so it
 * is the one `sending`-status copy that is kept, marked `failed` and carrying
 * the request that Retry will resend with the same `clientMsgId` (FR-3.8). After
 * a reload it comes back as failed, and nothing sends it until they tap.
 *
 * Pure: no React, no storage, no network.
 */

/** `message`, marked failed with the request Retry resends. Drops "Retrying…": it is no longer retrying. */
export function markFailed(message: SendingMessage, request: SendMessageRequest): FailedSendMessage {
  const { retrying: _retrying, ...rest } = message;
  void _retrying;
  return { ...rest, failed: { request } };
}

export function isFailedSend(message: ChatMessage): message is FailedSendMessage {
  return message.status === 'sending' && message.failed !== undefined;
}

const KINDS: ReadonlySet<unknown> = new Set(['text', 'image', 'video', 'document', 'audio', 'poll']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The `media` block of a stored voice send, field by field; anything malformed draws no waveform. */
function voiceMediaOf(value: unknown): { readonly media: MediaDto } | Record<string, never> {
  if (!isRecord(value)) return {};
  const { key, contentType, sizeBytes, durationMs, peaks } = value;
  if (
    typeof key !== 'string' ||
    typeof contentType !== 'string' ||
    typeof sizeBytes !== 'number' ||
    typeof durationMs !== 'number'
  ) {
    return {};
  }
  const usablePeaks =
    Array.isArray(peaks) && (peaks as unknown[]).every((peak) => typeof peak === 'number')
      ? (peaks as number[])
      : undefined;
  return {
    media: {
      key,
      contentType,
      sizeBytes,
      durationMs,
      ...(usablePeaks === undefined ? {} : { peaks: usablePeaks }),
    },
  };
}

/** The `poll` block of a stored poll send, field by field; anything malformed draws the question only. */
function pollOf(value: unknown): { readonly poll: CreatePollRequest } | Record<string, never> {
  if (!isRecord(value)) return {};
  const { options, multiple, anonymous, closesAt } = value;
  if (!Array.isArray(options) || !(options as unknown[]).every((option) => typeof option === 'string')) {
    return {};
  }
  return {
    poll: {
      options: options as string[],
      ...(multiple === true ? { multiple: true } : {}),
      ...(anonymous === true ? { anonymous: true } : {}),
      ...(typeof closesAt === 'string' ? { closesAt } : {}),
    },
  };
}

/**
 * What a storage returned, back into failed sends — field by field, never cast:
 * a malformed or foreign record is dropped, so a corrupt entry costs one message
 * and cannot break hydration. Always comes back `failed`, never `retrying`: this
 * is what keeps a rehydrated message from being treated as one in flight.
 */
export function parseFailedSends(value: unknown): FailedSendMessage[] {
  if (!Array.isArray(value)) return [];
  const result: FailedSendMessage[] = [];
  for (const item of value as unknown[]) {
    if (!isRecord(item) || item['status'] !== 'sending') continue;
    const { clientMsgId, conversationId, senderId, kind, body, createdAt, failed } = item;
    if (
      typeof clientMsgId !== 'string' ||
      typeof conversationId !== 'string' ||
      typeof senderId !== 'string' ||
      typeof body !== 'string' ||
      typeof createdAt !== 'string' ||
      !KINDS.has(kind) ||
      !isRecord(failed) ||
      !isRecord(failed['request'])
    ) {
      continue;
    }
    const request = failed['request'];
    if (request['clientMsgId'] !== clientMsgId || typeof request['body'] !== 'string') continue;

    result.push({
      status: 'sending',
      clientMsgId,
      conversationId,
      senderId,
      kind: kind as SendingMessage['kind'],
      body,
      createdAt,
      // The quote draws from the pointer the request carries; the thread resolves it.
      ...(typeof request['replyToMessageId'] === 'string'
        ? { replyTo: pointerTo(request['replyToMessageId']) }
        : {}),
      // A voice message draws its waveform from the request it will resend.
      ...(kind === 'audio' ? voiceMediaOf(request['media']) : {}),
      // A poll draws its options from the request it will resend.
      ...(kind === 'poll' ? pollOf(request['poll']) : {}),
      failed: { request: request as unknown as SendMessageRequest },
    });
  }
  return result;
}
