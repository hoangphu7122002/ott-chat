import { describe, expect, it } from 'vitest';
import { parseChatEvent } from '@analytics/adapters/inbound/sqs/translate.js';

describe('parseChatEvent', () => {
  it('accepts a well-formed MessageSent event', () => {
    const raw = {
      eventId: 'evt-1',
      occurredAt: '2026-09-25T10:00:00.000Z',
      type: 'MessageSent',
      messageId: 'msg-1',
      conversationId: 'conv-1',
      senderId: 'user-1',
      kind: 'text',
      preview: 'hi',
    };

    const result = parseChatEvent(raw);

    expect(result).toEqual({ ok: true, value: raw });
  });

  it('accepts a well-formed ReactionAdded event', () => {
    const raw = {
      eventId: 'evt-2',
      occurredAt: '2026-09-25T10:00:00.000Z',
      type: 'ReactionAdded',
      messageId: 'msg-1',
      conversationId: 'conv-1',
      reactorId: 'user-2',
      recipientId: 'user-1',
      reaction: 'heart',
    };

    const result = parseChatEvent(raw);

    expect(result).toEqual({ ok: true, value: raw });
  });

  it('rejects an unknown event type — a poisoned record must not crash the batch', () => {
    const result = parseChatEvent({
      eventId: 'evt-3',
      occurredAt: '2026-09-25T10:00:00.000Z',
      type: 'SomethingElse',
    });
    expect(result.ok).toBe(false);
  });

  it('rejects a MessageSent event missing a required field', () => {
    const result = parseChatEvent({
      eventId: 'evt-1',
      occurredAt: '2026-09-25T10:00:00.000Z',
      type: 'MessageSent',
      messageId: 'msg-1',
      conversationId: 'conv-1',
      // senderId missing
      kind: 'text',
      preview: 'hi',
    });
    expect(result.ok).toBe(false);
  });

  it('rejects a non-object body', () => {
    expect(parseChatEvent('not an object').ok).toBe(false);
    expect(parseChatEvent(null).ok).toBe(false);
  });
});
