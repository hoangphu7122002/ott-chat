import { describe, expect, it } from 'vitest';
import { parseEventBody } from '@realtime/adapters/inbound/sqs/translate.js';

describe('parseEventBody', () => {
  it('parses a well-formed MessageSent event', () => {
    const body = JSON.stringify({
      type: 'MessageSent',
      eventId: 'e1',
      occurredAt: '2026-09-25T10:00:00.000Z',
      messageId: 'm1',
      conversationId: 'c1',
      senderId: 's1',
      kind: 'text',
      preview: 'hi',
    });

    const result = parseEventBody(body);

    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({ type: 'MessageSent', eventId: 'e1' }),
    });
  });

  it('fails on JSON that does not parse at all', () => {
    const result = parseEventBody('{not json');

    expect(result.ok).toBe(false);
  });

  it('fails on well-formed JSON missing required fields', () => {
    const result = parseEventBody(JSON.stringify({ type: 'MessageSent', eventId: 'e1' }));

    expect(result.ok).toBe(false);
  });

  it('is ignored, not a failure, for ReactionAdded — realtime has nothing to announce for a reaction', () => {
    const body = JSON.stringify({
      type: 'ReactionAdded',
      eventId: 'e2',
      occurredAt: '2026-09-25T10:00:00.000Z',
      messageId: 'm1',
      conversationId: 'c1',
      reactorId: 'r1',
      recipientId: 'owner',
      reaction: 'heart',
    });

    const result = parseEventBody(body);

    expect(result).toEqual({ ok: true, value: 'ignored' });
  });

  it('is ignored, not a failure, for an event type this consumer does not handle at all', () => {
    // Forward-compatible: a future event type arriving later must not poison the queue.
    const body = JSON.stringify({
      type: 'SomeFutureEvent',
      eventId: 'e3',
      occurredAt: '2026-09-25T10:00:00.000Z',
    });

    const result = parseEventBody(body);

    expect(result).toEqual({ ok: true, value: 'ignored' });
  });
});
