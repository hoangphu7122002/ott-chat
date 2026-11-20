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

describe('a failed voice message (FR-5.14)', () => {
  const media = {
    key: 'uploads/u1/voice',
    contentType: 'audio/webm',
    sizeBytes: 900,
    durationMs: 2500,
    peaks: [1, 2, 3],
  };
  const voiceRequest: SendMessageRequest = { kind: 'audio', body: '', clientMsgId: 'client-v', media };
  const stored = (over: Record<string, unknown> = {}) => ({
    status: 'sending',
    clientMsgId: 'client-v',
    conversationId: 'c1',
    senderId: 'u1',
    kind: 'audio',
    body: '',
    createdAt: '2026-11-19T10:00:00.000Z',
    failed: { request: voiceRequest },
    ...over,
  });

  it('comes back after a reload with its waveform, still failed', () => {
    const [restored] = parseFailedSends([stored()]);
    expect(restored?.kind).toBe('audio');
    expect(restored?.media).toEqual(media);
    expect(restored !== undefined && isFailedSend(restored)).toBe(true);
  });

  it('keeps nothing from a malformed media block, but keeps the message', () => {
    const [restored] = parseFailedSends([
      stored({ failed: { request: { ...voiceRequest, media: { key: 1 } } } }),
    ]);
    expect(restored).toBeDefined();
    expect(restored?.media).toBeUndefined();
  });

  it('drops a non-numeric peak list rather than trusting it', () => {
    const [restored] = parseFailedSends([
      stored({ failed: { request: { ...voiceRequest, media: { ...media, peaks: ['x'] } } } }),
    ]);
    expect(restored?.media?.peaks).toBeUndefined();
  });
});

describe('a failed poll send (FR-5.17)', () => {
  const request: SendMessageRequest = {
    kind: 'poll',
    body: 'Lunch?',
    clientMsgId: 'client-p',
    poll: { options: ['Pho', 'Bun'], multiple: true, closesAt: '2026-11-21T00:00:00.000Z' },
  };
  const stored = (over: Record<string, unknown> = {}) => ({
    status: 'sending',
    clientMsgId: 'client-p',
    conversationId: 'c1',
    senderId: 'u1',
    kind: 'poll',
    body: 'Lunch?',
    createdAt: '2026-11-19T10:00:00.000Z',
    failed: { request },
    ...over,
  });

  it('comes back after a reload with its options, still failed', () => {
    const [restored] = parseFailedSends([stored()]);
    expect(restored?.kind).toBe('poll');
    expect(restored?.poll).toEqual(request.poll);
    expect(restored !== undefined && isFailedSend(restored)).toBe(true);
  });

  it('keeps the message but not a malformed poll block', () => {
    const [restored] = parseFailedSends([
      stored({ failed: { request: { ...request, poll: { options: [1] } } } }),
    ]);
    expect(restored).toBeDefined();
    expect(restored?.poll).toBeUndefined();
  });
});
