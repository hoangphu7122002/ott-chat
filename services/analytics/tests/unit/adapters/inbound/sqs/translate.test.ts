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

  it('ignores an event type it does not roll up, rather than failing on it', () => {
    // This test used to assert the opposite, and that assertion was the
    // defect: a well-formed event of a type this consumer has nothing to say
    // about was reported as a batch item failure, redelivered four times and
    // parked in the DLQ. `ReactionRemoved` (release #8) was the first event
    // added to `ChatEvent` since, and it would have done exactly that.
    //
    // Release #5's T0 promised "a third event later is an addition to this
    // union, never a breaking change to either arm". True of the type; this
    // parser is where it stopped being true.
    const result = parseChatEvent({
      eventId: 'evt-3',
      occurredAt: '2026-09-25T10:00:00.000Z',
      type: 'SomethingElse',
    });
    expect(result).toEqual({ ok: true, value: 'ignored' });
  });

  it('ignores ReactionRemoved — a reaction taken back is not a reaction given (FR-6.5)', () => {
    const result = parseChatEvent({
      eventId: 'evt-4',
      occurredAt: '2026-09-25T10:00:00.000Z',
      type: 'ReactionRemoved',
      messageId: 'msg-1',
      conversationId: 'conv-1',
      reactorId: 'user-1',
      recipientId: 'user-2',
    });
    expect(result).toEqual({ ok: true, value: 'ignored' });
  });

  it('still fails on a record that is malformed rather than merely unknown', () => {
    // The distinction the old test conflated: "I do not act on this" and
    // "this is not an event" are different answers, and only the second
    // belongs in the DLQ.
    const result = parseChatEvent('not an object at all');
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

  it('D-121 — parses a system MessageSent, so it is acknowledged, never sent to the DLQ', () => {
    const raw = {
      eventId: 'evt-sys',
      occurredAt: '2026-09-25T10:00:00.000Z',
      type: 'MessageSent',
      messageId: 'msg-sys',
      conversationId: 'conv-1',
      senderId: 'user-1',
      kind: 'system',
      preview: '',
    };
    expect(parseChatEvent(raw)).toEqual({ ok: true, value: raw });
  });
});
