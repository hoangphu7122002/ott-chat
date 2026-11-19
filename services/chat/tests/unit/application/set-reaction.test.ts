import { describe, expect, it } from 'vitest';
import {
  appError,
  err,
  ErrorCode,
  fixedClock,
  isErr,
  isOk,
  ok,
  type AppError,
  type Result,
} from '@ott/kernel';
import { setReaction } from '@chat/application/set-reaction.js';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  FakeReactionRepository,
} from '@chat/tests/unit/fakes.js';
import type { EventPublisher } from '@chat/application/ports.js';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';
import type { Message } from '@chat/domain/message.js';

const NOW = new Date('2026-01-01T00:00:00Z');

/** Local, hand-written fakes — same technique `send-message.test.ts` uses for `EventPublisher`. */
class RecordingEventPublisher implements EventPublisher {
  readonly published: ChatEvent[] = [];
  async publish(event: ChatEvent): Promise<Result<void, AppError>> {
    this.published.push(event);
    return ok(undefined);
  }
}

class ThrowingEventPublisher implements EventPublisher {
  async publish(): Promise<Result<void, AppError>> {
    throw new Error('publisher threw');
  }
}

class FailingEventPublisher implements EventPublisher {
  async publish(): Promise<Result<void, AppError>> {
    return err(appError(ErrorCode.Internal, 'sns unavailable'));
  }
}

/** A group: the block check does not reach it, so these tests keep proving what they proved before BUG-012. */
const groupConversation: Conversation = {
  id: 'convo-1',
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: 'Lớp CO5185' },
  avatarUrl: null,
  ownerId: 'member-1',
  createdAt: NOW,
  deletedAt: null,
};

const membership: Membership = {
  conversationId: 'convo-1',
  userId: 'member-1',
  role: { value: 'member' },
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
};

const message: Message = {
  id: 'message-1',
  conversationId: 'convo-1',
  senderId: 'sender-1',
  kind: { value: 'text' },
  body: 'hi',
  clientMsgId: 'client-1',
  seq: 1,
  createdAt: NOW,
  deletedAt: null,
  retractedAt: null,
  retractedBy: null,
  retractedReason: null,
};

const buildPorts = () => ({
  conversations: new FakeConversationRepository([groupConversation]),
  memberships: new FakeMembershipRepository([membership]),
  messages: new FakeMessageRepository([message]),
  reactions: new FakeReactionRepository(),
  clock: fixedClock(NOW),
});

const setHeart = (ports: ReturnType<typeof buildPorts>, callerId = 'member-1') =>
  setReaction(ports, {
    conversationId: 'convo-1',
    messageId: 'message-1',
    callerId,
    code: 'heart',
  });

describe('setReaction', () => {
  it('lets a member react to a message in their conversation', async () => {
    const ports = buildPorts();
    const result = await setHeart(ports);
    expect(isOk(result)).toBe(true);

    const summary = await ports.reactions.summarise(['message-1'], 'member-1');
    expect(summary.ok && summary.value.get('message-1')).toEqual([{ code: 'heart', count: 1, mine: true }]);
  });

  it('a second tap replaces the first rather than adding a row (D-105)', async () => {
    const ports = buildPorts();
    await setHeart(ports);
    const result = await setReaction(ports, {
      conversationId: 'convo-1',
      messageId: 'message-1',
      callerId: 'member-1',
      code: 'haha',
    });
    expect(isOk(result)).toBe(true);

    const summary = await ports.reactions.summarise(['message-1'], 'member-1');
    expect(summary.ok && summary.value.get('message-1')).toEqual([{ code: 'haha', count: 1, mine: true }]);
  });

  it('refuses someone who is not a member of the conversation', async () => {
    const ports = buildPorts();
    const result = await setHeart(ports, 'stranger');
    expect(isErr(result)).toBe(true);
  });

  it('rejects a reaction code that is not on the list', async () => {
    const ports = buildPorts();
    const result = await setReaction(ports, {
      conversationId: 'convo-1',
      messageId: 'message-1',
      callerId: 'member-1',
      code: 'not-a-real-code',
    });
    expect(isErr(result)).toBe(true);
  });

  it('refuses a message that does not exist', async () => {
    const ports = buildPorts();
    const result = await setReaction(ports, {
      conversationId: 'convo-1',
      messageId: 'no-such-message',
      callerId: 'member-1',
      code: 'heart',
    });
    expect(isErr(result)).toBe(true);
  });

  it('refuses a message from a different conversation', async () => {
    const ports = buildPorts();
    const result = await setReaction(ports, {
      conversationId: 'convo-2',
      messageId: 'message-1',
      callerId: 'member-1',
      code: 'heart',
    });
    expect(isErr(result)).toBe(true);
  });
});

describe('setReaction — publishing ReactionAdded', () => {
  it('publishes one ReactionAdded event, carrying the message sender as recipient', async () => {
    const events = new RecordingEventPublisher();
    const ports = { ...buildPorts(), events };

    const result = await setHeart(ports);
    expect(isOk(result)).toBe(true);

    expect(events.published).toHaveLength(1);
    const event = events.published[0];
    if (event === undefined || event.type !== 'ReactionAdded')
      throw new Error('expected a ReactionAdded event');
    expect(event.messageId).toBe('message-1');
    expect(event.conversationId).toBe('convo-1');
    expect(event.reactorId).toBe('member-1');
    expect(event.recipientId).toBe('sender-1');
    expect(event.reaction).toBe('heart');
    expect(event.occurredAt).toBe(NOW.toISOString());
  });

  it('still returns ok, and the reaction is stored, when the publisher throws', async () => {
    const ports = { ...buildPorts(), events: new ThrowingEventPublisher() };
    const result = await setHeart(ports);
    expect(isOk(result)).toBe(true);
    const summary = await ports.reactions.summarise(['message-1'], 'member-1');
    expect(summary.ok && summary.value.size).toBe(1);
  });

  it('still returns ok when the publisher returns a failed Result, not just when it throws', async () => {
    const ports = { ...buildPorts(), events: new FailingEventPublisher() };
    const result = await setHeart(ports);
    expect(isOk(result)).toBe(true);
  });

  it('sets the reaction normally when no publisher is wired', async () => {
    const result = await setHeart(buildPorts());
    expect(isOk(result)).toBe(true);
  });

  it('D-121 — refuses a reaction on a system message', async () => {
    const ports = {
      ...buildPorts(),
      messages: new FakeMessageRepository([
        {
          ...message,
          kind: { value: 'system' },
          body: '',
          system: { type: 'avatar_changed', actorId: 'owner-1' },
        },
      ]),
    };
    const result = await setHeart(ports);
    expect(isOk(result)).toBe(false);
  });
});
