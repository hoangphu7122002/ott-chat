import { describe, expect, it } from 'vitest';
import { parseEventBody } from '@notification/adapters/inbound/sqs/translate.js';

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

  it('D-129 — keeps memberIds on MessageSent, and rejects a malformed list', () => {
    const event = {
      type: 'MessageSent',
      eventId: 'e1',
      occurredAt: '2026-09-25T10:00:00.000Z',
      messageId: 'm1',
      conversationId: 'c1',
      senderId: 's1',
      kind: 'text',
      preview: 'hi',
    };

    expect(parseEventBody(JSON.stringify({ ...event, memberIds: ['s1', 'r1'] }))).toEqual({
      ok: true,
      value: expect.objectContaining({ memberIds: ['s1', 'r1'] }),
    });
    expect(parseEventBody(JSON.stringify({ ...event, memberIds: 'r1' })).ok).toBe(false);
    // a thin pre-cut-over event still parses
    expect(parseEventBody(JSON.stringify(event)).ok).toBe(true);
  });

  it('D-189 — keeps pushAudienceIds and senderName on MessageSent, and rejects a malformed list', () => {
    const base = {
      type: 'MessageSent',
      eventId: 'e1',
      occurredAt: '2026-09-25T10:00:00.000Z',
      messageId: 'm1',
      conversationId: 'c1',
      senderId: 's1',
      kind: 'text',
      preview: 'hi',
    };

    const parsed = parseEventBody(JSON.stringify({ ...base, pushAudienceIds: ['r1'], senderName: 'Ada' }));
    expect(
      parsed.ok && parsed.value !== 'ignored' && parsed.value.type === 'MessageSent' && parsed.value,
    ).toMatchObject({
      pushAudienceIds: ['r1'],
      senderName: 'Ada',
    });

    const legacy = parseEventBody(JSON.stringify(base));
    expect(legacy.ok && legacy.value !== 'ignored' && 'pushAudienceIds' in legacy.value).toBe(false);

    expect(parseEventBody(JSON.stringify({ ...base, pushAudienceIds: 'r1' })).ok).toBe(false);
  });

  it('FR-5.13 — keeps mentionedUserIds on MessageSent, and rejects a malformed list', () => {
    const event = {
      type: 'MessageSent',
      eventId: 'e1',
      occurredAt: '2026-09-25T10:00:00.000Z',
      messageId: 'm1',
      conversationId: 'c1',
      senderId: 's1',
      kind: 'text',
      preview: 'hi @r1',
      memberIds: ['s1', 'r1'],
    };

    expect(parseEventBody(JSON.stringify({ ...event, mentionedUserIds: ['r1'] }))).toEqual({
      ok: true,
      value: expect.objectContaining({ mentionedUserIds: ['r1'], memberIds: ['s1', 'r1'] }),
    });
    expect(parseEventBody(JSON.stringify({ ...event, mentionedUserIds: 'r1' })).ok).toBe(false);
    // an ordinary message has none, and the key stays absent
    const ordinary = parseEventBody(JSON.stringify(event));
    expect(ordinary.ok && 'mentionedUserIds' in (ordinary.value as object)).toBe(false);
  });

  it('FR-5.12 — ignores MessageEdited: an edit is not a new message, so nobody is notified again', () => {
    const result = parseEventBody(
      JSON.stringify({
        type: 'MessageEdited',
        eventId: 'e9',
        occurredAt: '2026-11-18T10:00:00.000Z',
        messageId: 'm1',
        conversationId: 'c1',
        senderId: 's1',
        memberIds: ['s1', 'r1'],
      }),
    );
    expect(result).toEqual({ ok: true, value: 'ignored' });
  });

  it('BUG-009 — ignores MessageRetracted: a retraction is not a new message, so nobody is notified', () => {
    const result = parseEventBody(
      JSON.stringify({
        type: 'MessageRetracted',
        eventId: 'e10',
        occurredAt: '2026-11-19T10:00:00.000Z',
        messageId: 'm1',
        conversationId: 'c1',
        seq: 3,
        memberIds: ['s1', 'r1'],
      }),
    );
    expect(result).toEqual({ ok: true, value: 'ignored' });
  });

  it('parses a well-formed ReactionAdded event', () => {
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

  it('fails on JSON that does not parse at all', () => {
    const result = parseEventBody('{not json');

    expect(result.ok).toBe(false);
  });

  it('fails on well-formed JSON missing required fields', () => {
    const result = parseEventBody(JSON.stringify({ type: 'MessageSent', eventId: 'e1' }));

    expect(result.ok).toBe(false);
  });

  it('is ignored, not a failure, for an event type this consumer does not handle', () => {
    // Forward-compatible: a fourth event type arriving later must not poison the queue.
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

  it('D-193 — keeps the push-type fields on MessageSent', () => {
    const event = {
      type: 'MessageSent',
      eventId: 'e1',
      occurredAt: '2026-09-25T10:00:00.000Z',
      messageId: 'm1',
      conversationId: 'c1',
      senderId: 's1',
      kind: 'system',
      preview: '',
      pushMentionIds: ['r1'],
      pushGroupAddedIds: ['r2'],
      conversationName: 'Team',
    };

    expect(parseEventBody(JSON.stringify(event))).toEqual({
      ok: true,
      value: expect.objectContaining({
        pushMentionIds: ['r1'],
        pushGroupAddedIds: ['r2'],
        conversationName: 'Team',
      }),
    });
    expect(parseEventBody(JSON.stringify({ ...event, pushMentionIds: 'r1' })).ok).toBe(false);
  });

  it('D-193 — keeps pushAudienceIds and reactorName on ReactionAdded, and leaves absent optionals absent', () => {
    const event = {
      type: 'ReactionAdded',
      eventId: 'e2',
      occurredAt: '2026-09-25T10:00:00.000Z',
      messageId: 'm1',
      conversationId: 'c1',
      reactorId: 'r1',
      recipientId: 'sender',
      reaction: 'heart',
    };

    expect(
      parseEventBody(JSON.stringify({ ...event, pushAudienceIds: ['sender'], reactorName: 'Rae' })),
    ).toEqual({
      ok: true,
      value: expect.objectContaining({ pushAudienceIds: ['sender'], reactorName: 'Rae' }),
    });
    const bare = parseEventBody(JSON.stringify(event));
    expect(bare.ok && typeof bare.value === 'object' && 'pushAudienceIds' in bare.value).toBe(false);
  });

  it('D-193 — parses a FriendshipChanged snapshot, with or without the requester name', () => {
    const event = {
      type: 'FriendshipChanged',
      eventId: 'f1',
      occurredAt: '2026-09-25T10:00:00.000Z',
      requestId: 'req1',
      fromUserId: 'a',
      toUserId: 'b',
      status: 'pending',
      deletedAt: null,
    };

    expect(parseEventBody(JSON.stringify({ ...event, fromDisplayName: 'Ada' }))).toEqual({
      ok: true,
      value: expect.objectContaining({ type: 'FriendshipChanged', toUserId: 'b', fromDisplayName: 'Ada' }),
    });
    const old = parseEventBody(JSON.stringify(event));
    expect(old.ok && typeof old.value === 'object' && 'fromDisplayName' in old.value).toBe(false);
    expect(parseEventBody(JSON.stringify({ ...event, toUserId: undefined })).ok).toBe(false);
  });
});
