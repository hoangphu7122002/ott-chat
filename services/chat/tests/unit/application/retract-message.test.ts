import { describe, expect, it } from 'vitest';
import { retractMessage } from '@chat/application/retract-message.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Message } from '@chat/domain/message.js';
import {
  FakeConversationRepository,
  FakeMessageRepository,
  RecordingEventPublisher,
} from '@chat/tests/unit/fakes.js';

const NOW = new Date('2026-09-26T00:00:00.000Z');
const clock = { now: () => NOW };

const CONVERSATION = '01900000-0000-7000-8000-000000000001';
const SENDER = '00000000-0000-4000-8000-00000000000a';
const SOMEONE_ELSE = '00000000-0000-4000-8000-00000000000b';

const message = (over: Partial<Message> = {}): Message => ({
  id: 'msg-1',
  conversationId: CONVERSATION,
  senderId: SENDER,
  kind: { value: 'text' },
  body: 'something regrettable',
  clientMsgId: 'client-1',
  seq: 7,
  createdAt: new Date('2026-09-25T00:00:00.000Z'),
  deletedAt: null,
  retractedAt: null,
  retractedBy: null,
  retractedReason: null,
  ...over,
});

const conversation: Conversation = {
  id: CONVERSATION,
  kind: { value: 'direct' },
  directKey: `${SENDER}:${SOMEONE_ELSE}`,
  groupName: null,
  avatarUrl: null,
  ownerId: null,
  createdAt: new Date('2026-09-01T00:00:00.000Z'),
  deletedAt: null,
};

const ports = (seed: Message[]) => ({
  conversations: new FakeConversationRepository([conversation]),
  messages: new FakeMessageRepository(seed),
  clock,
});

describe('retractMessage — a user (FR-5.6)', () => {
  it('retracts their own message, recording who but no reason', async () => {
    const p = ports([message()]);

    const result = await retractMessage(p, {
      conversationId: CONVERSATION,
      messageId: 'msg-1',
      by: { kind: 'user', userId: SENDER },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.retractedAt).toEqual(NOW);
    expect(result.value.retractedBy).toBe(SENDER);
    // A user owes no reason, and one must not be invented for them.
    expect(result.value.retractedReason).toBeNull();
  });

  it('refuses to retract someone else’s message', async () => {
    const p = ports([message()]);

    const result = await retractMessage(p, {
      conversationId: CONVERSATION,
      messageId: 'msg-1',
      by: { kind: 'user', userId: SOMEONE_ELSE },
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('FORBIDDEN');
  });

  it('does not retract a message that belongs to a different conversation', async () => {
    // The whole point: `:id` and `:messageId` are independent path parameters.
    // Without the cross-check, a member of any conversation could name any
    // message id in the system, and for their *own* messages the sender check
    // would pass.
    const p = ports([message({ conversationId: 'some-other-conversation' })]);

    const result = await retractMessage(p, {
      conversationId: CONVERSATION,
      messageId: 'msg-1',
      by: { kind: 'user', userId: SENDER },
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('NOT_FOUND');
  });
});

describe('retractMessage — moderation (FR-7.2)', () => {
  it('retracts a message it did not send, and records why', async () => {
    const p = ports([message()]);

    const result = await retractMessage(p, {
      conversationId: CONVERSATION,
      messageId: 'msg-1',
      by: { kind: 'service', reason: 'contains a banned term: "idiot"' },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.retractedAt).toEqual(NOW);
    // Null, not a user id: a service is not a person, and putting one there
    // would attribute the retraction to whoever happened to be handy.
    expect(result.value.retractedBy).toBeNull();
    expect(result.value.retractedReason).toBe('contains a banned term: "idiot"');
  });

  it('is idempotent, and the first retraction’s reason survives the second', async () => {
    // SQS delivers at least once, so this is a normal path rather than an edge
    // case — and a second call overwriting the reason would rewrite the record
    // of why a message was withdrawn.
    const p = ports([message()]);
    const first = await retractMessage(p, {
      conversationId: CONVERSATION,
      messageId: 'msg-1',
      by: { kind: 'service', reason: 'the real reason' },
    });
    expect(first.ok).toBe(true);

    const second = await retractMessage(p, {
      conversationId: CONVERSATION,
      messageId: 'msg-1',
      by: { kind: 'service', reason: 'a different reason' },
    });

    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.retractedReason).toBe('the real reason');
  });

  describe('retractMessage — publishes MessageRetracted (BUG-009)', () => {
    const withEvents = (seed: Message[]) => {
      const events = new RecordingEventPublisher();
      return { events, ports: { ...ports(seed), events } };
    };

    it('publishes one MessageRetracted for a user retraction, with seq and who, and never MessageSent', async () => {
      const { events, ports: p } = withEvents([message()]);

      await retractMessage(p, {
        conversationId: CONVERSATION,
        messageId: 'msg-1',
        by: { kind: 'user', userId: SENDER },
      });

      expect(events.published).toHaveLength(1);
      expect(events.published[0]).toMatchObject({
        type: 'MessageRetracted',
        messageId: 'msg-1',
        conversationId: CONVERSATION,
        seq: 7,
        retractedBy: SENDER,
      });
      expect(events.published[0]).not.toHaveProperty('reason');
    });

    it('publishes for a moderation retraction too (FR-7.2): the reason, and no retractedBy', async () => {
      const { events, ports: p } = withEvents([message()]);

      await retractMessage(p, {
        conversationId: CONVERSATION,
        messageId: 'msg-1',
        by: { kind: 'service', reason: 'banned term' },
      });

      expect(events.published).toHaveLength(1);
      expect(events.published[0]).toMatchObject({ type: 'MessageRetracted', reason: 'banned term' });
      expect(events.published[0]).not.toHaveProperty('retractedBy');
    });

    it('a repeated retraction publishes nothing: only a retraction that happened is announced', async () => {
      const { events, ports: p } = withEvents([message()]);
      const input = {
        conversationId: CONVERSATION,
        messageId: 'msg-1',
        by: { kind: 'user', userId: SENDER },
      } as const;

      await retractMessage(p, input);
      await retractMessage(p, input);

      expect(events.published).toHaveLength(1);
    });

    it('a refused retraction publishes nothing', async () => {
      const { events, ports: p } = withEvents([message()]);

      const result = await retractMessage(p, {
        conversationId: CONVERSATION,
        messageId: 'msg-1',
        by: { kind: 'user', userId: SOMEONE_ELSE },
      });

      expect(result.ok).toBe(false);
      expect(events.published).toHaveLength(0);
    });

    it('still retracts when no publisher is configured', async () => {
      const result = await retractMessage(
        { ...ports([message()]), events: undefined },
        { conversationId: CONVERSATION, messageId: 'msg-1', by: { kind: 'user', userId: SENDER } },
      );
      expect(result.ok).toBe(true);
    });
  });

  describe('retractMessage — a system message (D-121)', () => {
    it('refuses, even for its actor: it is the group history, not something they said', async () => {
      const p = ports([
        message({ kind: { value: 'system' }, body: '', system: { type: 'member_left', actorId: SENDER } }),
      ]);
      const result = await retractMessage(p, {
        conversationId: CONVERSATION,
        messageId: 'msg-1',
        by: { kind: 'user', userId: SENDER },
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe('INVALID');
    });
  });
});
