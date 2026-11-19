import { describe, expect, it } from 'vitest';
import type { SendMessageRequest } from '@chat/contract/api/message';
import { isFailedSend, markFailed, parseFailedSends } from './failed-send';
import { merge } from './merge';
import type { SendingMessage, SentMessage } from './types';

const request: SendMessageRequest = { kind: 'text', body: 'hello', clientMsgId: 'client-1' };

const sending = (overrides: Partial<SendingMessage> = {}): SendingMessage => ({
  status: 'sending',
  clientMsgId: 'client-1',
  conversationId: 'c1',
  senderId: 'u1',
  kind: 'text',
  body: 'hello',
  createdAt: '2026-11-19T10:00:00.000Z',
  ...overrides,
});

const sent = (): SentMessage => ({
  status: 'sent',
  id: 'm1',
  conversationId: 'c1',
  senderId: 'u1',
  senderDisplayName: null,
  kind: 'text',
  body: 'hello',
  clientMsgId: 'client-1',
  seq: 1,
  createdAt: '2026-11-19T10:00:00.000Z',
});

describe('markFailed (BUG-013)', () => {
  it('keeps the request Retry resends, and the same clientMsgId (FR-3.8)', () => {
    const failed = markFailed(sending(), request);
    expect(failed.failed.request).toBe(request);
    expect(failed.clientMsgId).toBe('client-1');
    expect(isFailedSend(failed)).toBe(true);
  });

  it('is no longer "Retrying…"', () => {
    expect(markFailed(sending({ retrying: true }), request).retrying).toBeUndefined();
  });

  it('is told apart from a send still in flight', () => {
    expect(isFailedSend(sending())).toBe(false);
    expect(isFailedSend(sent())).toBe(false);
  });

  it('replaces its own in-flight copy in the list rather than appearing twice', () => {
    const merged = merge([sending()], [markFailed(sending(), request)]);
    expect(merged).toHaveLength(1);
    expect(isFailedSend(merged[0]!)).toBe(true);
  });

  it('is replaced by the sent message when Retry succeeds, and dropped if the server already had it', () => {
    expect(merge([markFailed(sending(), request)], [sent()])).toEqual([sent()]);
    expect(merge([sent()], [markFailed(sending(), request)])).toEqual([sent()]);
  });
});

describe('parseFailedSends (BUG-013)', () => {
  const stored = () => JSON.parse(JSON.stringify(markFailed(sending(), request))) as unknown;

  it('restores a failed send as failed, with its request', () => {
    const [restored, ...rest] = parseFailedSends([stored()]);
    expect(rest).toEqual([]);
    expect(restored).toEqual(markFailed(sending(), request));
  });

  it('never restores one as in flight: a record without `failed` is dropped, not turned into "sending"', () => {
    expect(parseFailedSends([sending()])).toEqual([]);
  });

  it('draws a reply quote from the request pointer', () => {
    const reply = { ...request, replyToMessageId: 'm0' };
    const [restored] = parseFailedSends([JSON.parse(JSON.stringify(markFailed(sending(), reply)))]);
    expect(restored?.replyTo).toEqual({ messageId: 'm0', original: null });
  });

  it('drops anything malformed instead of throwing', () => {
    const good = stored() as Record<string, unknown>;
    expect(
      parseFailedSends([
        null,
        'x',
        { ...good, status: 'sent' },
        { ...good, conversationId: 3 },
        { ...good, kind: 'system' },
        { ...good, failed: {} },
        { ...good, failed: { request: { ...request, clientMsgId: 'other' } } },
      ]),
    ).toEqual([]);
    expect(parseFailedSends(undefined)).toEqual([]);
    expect(parseFailedSends({})).toEqual([]);
  });
});
