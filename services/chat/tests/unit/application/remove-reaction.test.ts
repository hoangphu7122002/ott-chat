import { describe, expect, it } from 'vitest';
import { fixedClock, isErr, isOk, ok, type AppError, type Result } from '@ott/kernel';
import { setReaction } from '@chat/application/set-reaction.js';
import { removeReaction } from '@chat/application/remove-reaction.js';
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

class RecordingEventPublisher implements EventPublisher {
  readonly published: ChatEvent[] = [];
  async publish(event: ChatEvent): Promise<Result<void, AppError>> {
    this.published.push(event);
    return ok(undefined);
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

const remove = (ports: ReturnType<typeof buildPorts>, callerId = 'member-1') =>
  removeReaction(ports, { conversationId: 'convo-1', messageId: 'message-1', callerId });

describe('removeReaction', () => {
  it('removes the caller’s own reaction — the row is gone, not zeroed', async () => {
    const ports = buildPorts();
    await setReaction(ports, {
      conversationId: 'convo-1',
      messageId: 'message-1',
      callerId: 'member-1',
      code: 'heart',
    });

    const result = await remove(ports);
    expect(isOk(result)).toBe(true);

    const summary = await ports.reactions.summarise(['message-1'], 'member-1');
    expect(summary.ok && summary.value.get('message-1')).toBeUndefined();
  });

  it('is idempotent — removing twice, or removing one that never existed, still answers ok', async () => {
    const ports = buildPorts();
    const first = await remove(ports);
    const second = await remove(ports);
    expect(isOk(first)).toBe(true);
    expect(isOk(second)).toBe(true);
  });

  it('refuses someone who is not a member of the conversation', async () => {
    const ports = buildPorts();
    const result = await remove(ports, 'stranger');
    expect(isErr(result)).toBe(true);
  });

  it('refuses a message that does not exist', async () => {
    const ports = buildPorts();
    const result = await removeReaction(ports, {
      conversationId: 'convo-1',
      messageId: 'no-such-message',
      callerId: 'member-1',
    });
    expect(isErr(result)).toBe(true);
  });

  it('publishes ReactionRemoved — not a ReactionAdded with an empty code', async () => {
    const events = new RecordingEventPublisher();
    const ports = { ...buildPorts(), events };
    await setReaction(ports, {
      conversationId: 'convo-1',
      messageId: 'message-1',
      callerId: 'member-1',
      code: 'heart',
    });
    events.published.length = 0;

    const result = await remove(ports);
    expect(isOk(result)).toBe(true);

    expect(events.published).toHaveLength(1);
    const event = events.published[0];
    // This used to be `ReactionAdded` with `reaction: ''`, and the assertion
    // said so. It was right for `realtime`, which rebroadcasts the whole
    // summary, and wrong for the two consumers that read the code: analytics
    // counted removals as reactions given, and notification told the
    // message's owner someone had reacted when they had un-reacted.
    if (event === undefined || event.type !== 'ReactionRemoved')
      throw new Error(`expected a ReactionRemoved event, got ${String(event?.type)}`);
    expect(event.messageId).toBe('message-1');
    expect(event.conversationId).toBe('convo-1');
    expect(event.reactorId).toBe('member-1');
    expect(event.recipientId).toBe('sender-1');
    // No `reaction` field at all — see contract/events/reaction-removed.ts.
    expect('reaction' in event).toBe(false);
  });

  it('still returns ok when no publisher is wired', async () => {
    const result = await remove(buildPorts());
    expect(isOk(result)).toBe(true);
  });
});
