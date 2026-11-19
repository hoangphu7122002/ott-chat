import { describe, expect, it } from 'vitest';
import { parseAnalyticsEvent } from '@analytics/adapters/inbound/sqs/translate.js';

describe('parseAnalyticsEvent', () => {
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

    const result = parseAnalyticsEvent(raw);

    expect(result).toEqual({ ok: true, value: { stream: 'rollup', event: raw } });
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

    const result = parseAnalyticsEvent(raw);

    expect(result).toEqual({ ok: true, value: { stream: 'rollup', event: raw } });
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
    const result = parseAnalyticsEvent({
      eventId: 'evt-3',
      occurredAt: '2026-09-25T10:00:00.000Z',
      type: 'SomethingElse',
    });
    expect(result).toEqual({ ok: true, value: 'ignored' });
  });

  it('FR-5.12 — ignores MessageEdited, so an edit is never rolled up as a second message (FR-6.3)', () => {
    const result = parseAnalyticsEvent({
      eventId: 'evt-5',
      occurredAt: '2026-11-18T10:00:00.000Z',
      type: 'MessageEdited',
      messageId: 'msg-1',
      conversationId: 'conv-1',
      senderId: 'user-1',
    });
    expect(result).toEqual({ ok: true, value: 'ignored' });
  });

  it('BUG-009 — ignores MessageRetracted: the message was counted when sent (FR-6.3)', () => {
    const result = parseAnalyticsEvent({
      eventId: 'evt-6',
      occurredAt: '2026-11-19T10:00:00.000Z',
      type: 'MessageRetracted',
      messageId: 'msg-1',
      conversationId: 'conv-1',
      seq: 3,
    });
    expect(result).toEqual({ ok: true, value: 'ignored' });
  });

  it('ignores ReactionRemoved — a reaction taken back is not a reaction given (FR-6.5)', () => {
    const result = parseAnalyticsEvent({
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
    const result = parseAnalyticsEvent('not an object at all');
    expect(result.ok).toBe(false);
  });

  it('rejects a MessageSent event missing a required field', () => {
    const result = parseAnalyticsEvent({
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
    expect(parseAnalyticsEvent('not an object').ok).toBe(false);
    expect(parseAnalyticsEvent(null).ok).toBe(false);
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
    expect(parseAnalyticsEvent(raw)).toEqual({ ok: true, value: { stream: 'rollup', event: raw } });
  });

  describe('what a MessageSent carries beyond its envelope (D-150)', () => {
    const base = {
      eventId: 'evt-f',
      occurredAt: '2026-09-25T10:00:00.000Z',
      type: 'MessageSent',
      messageId: 'msg-1',
      conversationId: 'conv-1',
      senderId: 'user-1',
      kind: 'text',
      preview: 'hi',
    };
    const eventOf = (raw: unknown) => {
      const parsed = parseAnalyticsEvent(raw);
      if (!parsed.ok || parsed.value === 'ignored' || parsed.value.stream !== 'rollup') {
        throw new Error('expected a rollup event');
      }
      return parsed.value.event;
    };

    it('reads reply, forward, distinct mentions and media size off message, and keeps memberIds', () => {
      const event = eventOf({
        ...base,
        kind: 'image',
        memberIds: ['user-1', 'user-2'],
        message: {
          id: 'msg-1',
          body: '',
          replyTo: { messageId: 'm0', original: null },
          forwarded: true,
          mentions: [
            { userId: 'user-2', start: 0, length: 3 },
            { userId: 'user-2', start: 5, length: 3 },
            { userId: 'user-3', start: 9, length: 3 },
          ],
          media: { key: 'k', contentType: 'image/png', sizeBytes: 2048 },
        },
      });

      expect(event).toMatchObject({
        memberIds: ['user-1', 'user-2'],
        facts: {
          isReply: true,
          forwarded: true,
          mentionedUserIds: ['user-2', 'user-3'],
          mediaBytes: 2048,
          membership: null,
        },
      });
      // The chat DTO itself never reaches the use case.
      expect(event).not.toHaveProperty('message');
    });

    it('falls back to the event-level mentionedUserIds when the message carries no mentions', () => {
      const event = eventOf({ ...base, mentionedUserIds: ['user-9'], message: { id: 'msg-1' } });
      expect(event).toMatchObject({ facts: { mentionedUserIds: ['user-9'] } });
    });

    it('turns a system message into join and leave counts', () => {
      const added = eventOf({
        ...base,
        kind: 'system',
        preview: '',
        memberIds: ['a', 'b', 'c', 'd'],
        message: { system: { type: 'members_added', actorId: 'a', userIds: ['c', 'd'] } },
      });
      const left = eventOf({
        ...base,
        kind: 'system',
        preview: '',
        message: { system: { type: 'member_left', actorId: 'a' } },
      });
      const created = eventOf({
        ...base,
        kind: 'system',
        preview: '',
        memberIds: ['a', 'b', 'c'],
        message: { system: { type: 'group_created', actorId: 'a', name: 'G' } },
      });

      expect(added).toMatchObject({ facts: { membership: { joined: 2, left: 0 } } });
      expect(left).toMatchObject({ facts: { membership: { joined: 0, left: 1 } } });
      expect(created).toMatchObject({ facts: { membership: { joined: 3, left: 0 } } });
    });

    it('a message of a shape it does not expect costs the extra figures, never the event', () => {
      const event = eventOf({ ...base, message: 'garbage', memberIds: 'garbage' });
      expect(event).toMatchObject({ kind: 'text', senderId: 'user-1' });
      expect(event).not.toHaveProperty('facts');
      expect(event).not.toHaveProperty('memberIds');
    });
  });

  describe('directory events (D-129, D-130)', () => {
    const envelope = { eventId: 'evt-d', occurredAt: '2026-09-25T10:00:00.000Z' };
    const profile = {
      ...envelope,
      type: 'ProfileChanged',
      userId: 'user-1',
      email: 'a@example.test',
      displayName: 'A',
      avatarUrl: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      deletedAt: null,
    };
    const admin = {
      ...envelope,
      type: 'AdminChanged',
      userId: 'user-1',
      email: 'a@example.test',
      isAdmin: true,
    };
    const conversation = {
      ...envelope,
      type: 'ConversationChanged',
      conversationId: 'conv-1',
      kind: 'group',
      name: 'Team',
      ownerId: 'user-1',
      createdAt: '2026-09-01T00:00:00.000Z',
      deletedAt: null,
    };

    it.each([
      ['ProfileChanged', profile],
      ['AdminChanged', admin],
      ['ConversationChanged', conversation],
    ])('parses a valid %s onto the directory stream', (_name, raw) => {
      expect(parseAnalyticsEvent(raw)).toEqual({ ok: true, value: { stream: 'directory', event: raw } });
    });

    it('accepts null for the nullable fields', () => {
      const raw = { ...conversation, name: null, ownerId: null, deletedAt: '2026-09-26T00:00:00.000Z' };
      expect(parseAnalyticsEvent(raw)).toEqual({ ok: true, value: { stream: 'directory', event: raw } });
    });

    it.each([
      ['ProfileChanged missing displayName', { ...profile, displayName: undefined }],
      ['ProfileChanged with avatarUrl key absent', { ...profile, avatarUrl: undefined }],
      ['ProfileChanged with wrong-typed email', { ...profile, email: 5 }],
      ['AdminChanged missing isAdmin', { ...admin, isAdmin: undefined }],
      ['AdminChanged with string isAdmin', { ...admin, isAdmin: 'true' }],
      ['ConversationChanged missing conversationId', { ...conversation, conversationId: undefined }],
      ['ConversationChanged with unknown kind', { ...conversation, kind: 'channel' }],
    ])('fails on %s, never ignores it', (_name, raw) => {
      const result = parseAnalyticsEvent(raw);
      expect(result.ok).toBe(false);
    });

    it('still ignores an unknown type', () => {
      expect(parseAnalyticsEvent({ ...envelope, type: 'SomethingNew' })).toEqual({
        ok: true,
        value: 'ignored',
      });
    });
  });
});
