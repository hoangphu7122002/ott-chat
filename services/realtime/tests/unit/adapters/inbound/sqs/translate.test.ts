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

  it('parses a well-formed ReadAdvanced event (FR-3.7)', () => {
    const result = parseEventBody(
      JSON.stringify({
        type: 'ReadAdvanced',
        eventId: 'e9',
        occurredAt: '2026-09-25T10:00:00.000Z',
        conversationId: 'c1',
        readerId: 'u1',
        lastReadSeq: 3,
        memberIds: ['u1', 'u2'],
      }),
    );

    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({ type: 'ReadAdvanced', readerId: 'u1', lastReadSeq: 3 }),
    });
  });

  it('parses a well-formed DeliveredAdvanced event (FR-3.7, D-165)', () => {
    const result = parseEventBody(
      JSON.stringify({
        type: 'DeliveredAdvanced',
        eventId: 'e10',
        occurredAt: '2026-09-25T10:00:00.000Z',
        conversationId: 'c1',
        userId: 'u1',
        lastDeliveredSeq: 3,
        memberIds: ['u1', 'u2'],
      }),
    );

    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({ type: 'DeliveredAdvanced', userId: 'u1', lastDeliveredSeq: 3 }),
    });
  });

  it('fails on a DeliveredAdvanced event with a non-numeric lastDeliveredSeq', () => {
    const result = parseEventBody(
      JSON.stringify({
        type: 'DeliveredAdvanced',
        eventId: 'e10',
        occurredAt: '2026-09-25T10:00:00.000Z',
        conversationId: 'c1',
        userId: 'u1',
        lastDeliveredSeq: 'three',
      }),
    );

    expect(result.ok).toBe(false);
  });

  it('fails on a ReadAdvanced event with a non-numeric lastReadSeq', () => {
    const result = parseEventBody(
      JSON.stringify({
        type: 'ReadAdvanced',
        eventId: 'e9',
        occurredAt: '2026-09-25T10:00:00.000Z',
        conversationId: 'c1',
        readerId: 'u1',
        lastReadSeq: 'three',
      }),
    );

    expect(result.ok).toBe(false);
  });

  it('fails on JSON that does not parse at all', () => {
    const result = parseEventBody('{not json');

    expect(result.ok).toBe(false);
  });

  it('fails on well-formed JSON missing required fields', () => {
    const result = parseEventBody(JSON.stringify({ type: 'MessageSent', eventId: 'e1' }));

    expect(result.ok).toBe(false);
  });

  it('parses a well-formed ReactionAdded event (release #7 — it used to be ignored)', () => {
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

    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({ type: 'ReactionAdded', eventId: 'e2' }),
    });
  });

  it('fails on a well-formed ReactionAdded event missing required fields', () => {
    const result = parseEventBody(JSON.stringify({ type: 'ReactionAdded', eventId: 'e2' }));
    expect(result.ok).toBe(false);
  });

  it('parses a ReactionAdded event whose reaction is empty — removeReaction publishes exactly this', () => {
    const body = JSON.stringify({
      type: 'ReactionAdded',
      eventId: 'e4',
      occurredAt: '2026-09-25T10:00:00.000Z',
      messageId: 'm1',
      conversationId: 'c1',
      reactorId: 'r1',
      recipientId: 'owner',
      reaction: '',
    });

    const result = parseEventBody(body);

    expect(result.ok).toBe(true);
  });

  it('FR-5.12 — parses a MessageEdited event, carrying the message and members through', () => {
    const result = parseEventBody(
      JSON.stringify({
        type: 'MessageEdited',
        eventId: 'e-edit',
        occurredAt: '2026-11-18T10:02:00.000Z',
        messageId: 'm1',
        conversationId: 'c1',
        senderId: 's1',
        message: { id: 'm1', conversationId: 'c1', body: 'new text', editedAt: '2026-11-18T10:02:00.000Z' },
        memberIds: ['s1', 'r1'],
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok || result.value === 'ignored') return;
    expect(result.value.type).toBe('MessageEdited');
    expect(result.value).toMatchObject({ memberIds: ['s1', 'r1'], message: { body: 'new text' } });
  });

  it('FR-5.12 — a MessageEdited with no senderId is malformed, so it fails rather than being dropped', () => {
    const result = parseEventBody(
      JSON.stringify({
        type: 'MessageEdited',
        eventId: 'e-edit',
        occurredAt: '2026-11-18T10:02:00.000Z',
        messageId: 'm1',
        conversationId: 'c1',
      }),
    );
    expect(result.ok).toBe(false);
  });

  it('BUG-009 — parses a MessageRetracted event, carrying the retracted message and members through', () => {
    const result = parseEventBody(
      JSON.stringify({
        type: 'MessageRetracted',
        eventId: 'e-retract',
        occurredAt: '2026-11-19T10:02:00.000Z',
        messageId: 'm1',
        conversationId: 'c1',
        seq: 3,
        retractedBy: 's1',
        message: { id: 'm1', conversationId: 'c1', body: '', retractedAt: '2026-11-19T10:02:00.000Z' },
        memberIds: ['s1', 'r1'],
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok || result.value === 'ignored') return;
    expect(result.value.type).toBe('MessageRetracted');
    expect(result.value).toMatchObject({
      memberIds: ['s1', 'r1'],
      message: { retractedAt: expect.any(String) },
    });
  });

  it('BUG-009 — a MessageRetracted with no seq is malformed, so it fails rather than being dropped', () => {
    const result = parseEventBody(
      JSON.stringify({
        type: 'MessageRetracted',
        eventId: 'e-retract',
        occurredAt: '2026-11-19T10:02:00.000Z',
        messageId: 'm1',
        conversationId: 'c1',
      }),
    );
    expect(result.ok).toBe(false);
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

  it('D-121 — parses a system MessageSent rather than failing it into the DLQ', () => {
    const result = parseEventBody(
      JSON.stringify({
        type: 'MessageSent',
        eventId: 'e-sys',
        occurredAt: '2026-09-25T10:00:00.000Z',
        messageId: 'm-sys',
        conversationId: 'c1',
        senderId: 'sender',
        kind: 'system',
        preview: '',
      }),
    );
    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({ type: 'MessageSent', kind: 'system' }),
    });
  });

  describe('D-129 — state carried by the event', () => {
    const base = { eventId: 'e1', occurredAt: '2026-09-25T10:00:00.000Z', conversationId: 'c1' };
    const message = { id: 'm1', conversationId: 'c1', body: 'hi', seq: 3, extra: { kept: true } };

    it('keeps message (every field) and memberIds on MessageSent', () => {
      const result = parseEventBody(
        JSON.stringify({
          ...base,
          type: 'MessageSent',
          messageId: 'm1',
          senderId: 's1',
          kind: 'text',
          preview: 'hi',
          message,
          memberIds: ['s1', 'r1'],
        }),
      );
      expect(result).toEqual({
        ok: true,
        value: expect.objectContaining({ message, memberIds: ['s1', 'r1'] }),
      });
    });

    it('keeps reactions and memberIds on ReactionAdded and ReactionRemoved', () => {
      const carried = { reactions: [{ userId: 'r1', code: 'heart' }], memberIds: ['r1', 'o1'] };
      const fields = { ...base, messageId: 'm1', reactorId: 'r1', recipientId: 'o1', ...carried };
      expect(parseEventBody(JSON.stringify({ ...fields, type: 'ReactionAdded', reaction: 'heart' }))).toEqual(
        {
          ok: true,
          value: expect.objectContaining(carried),
        },
      );
      expect(parseEventBody(JSON.stringify({ ...fields, type: 'ReactionRemoved' }))).toEqual({
        ok: true,
        value: expect.objectContaining(carried),
      });
    });

    it('rejects malformed carried state instead of passing it on', () => {
      const bad = (extra: Record<string, unknown>) =>
        parseEventBody(
          JSON.stringify({
            ...base,
            type: 'ReactionRemoved',
            messageId: 'm1',
            reactorId: 'r1',
            recipientId: 'o1',
            ...extra,
          }),
        ).ok;
      expect(bad({ memberIds: 'r1' })).toBe(false);
      expect(bad({ reactions: [{ userId: 'r1' }] })).toBe(false);
      expect(
        parseEventBody(
          JSON.stringify({
            ...base,
            type: 'MessageSent',
            messageId: 'm1',
            senderId: 's1',
            kind: 'text',
            preview: '',
            message: { id: 1 },
          }),
        ).ok,
      ).toBe(false);
    });

    it('still parses a thin event from before the cut-over', () => {
      const result = parseEventBody(
        JSON.stringify({
          ...base,
          type: 'MessageSent',
          messageId: 'm1',
          senderId: 's1',
          kind: 'text',
          preview: 'hi',
        }),
      );
      expect(result.ok).toBe(true);
    });
  });
});
