import { describe, expect, it } from 'vitest';
import { fixedClock } from '@ott/kernel';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import type { ReactionAddedEvent } from '@chat/contract/events/reaction-added.js';
import type { FriendshipChangedEvent } from '@identity/contract/events/friendship-changed.js';
import { PUSH_HANDLER_NAME } from '@notification/application/ports.js';
import { sendFriendRequestPush } from '@notification/application/send-friend-request-push.js';
import { sendMessagePush } from '@notification/application/send-message-push.js';
import { sendReactionPush } from '@notification/application/send-reaction-push.js';
import { FakeEventStore } from '@notification/tests/unit/fakes.js';
import { makePushPorts } from '@notification/tests/unit/push-fakes.js';

// D-193, FR-8.7 — the push types beyond a plain message, and the person's own switches.

function setup() {
  const events = new FakeEventStore();
  const ports = makePushPorts(events, fixedClock(new Date('2026-11-21T10:00:01.000Z')));
  ports.devices.seed('r1', 'r1-phone');
  ports.devices.seed('r2', 'r2-phone');
  ports.devices.seedWebPush('r1', 'r1-web');
  return { events, ports };
}

const message: MessageSentEvent = {
  type: 'MessageSent',
  eventId: 'e1',
  occurredAt: '2026-11-21T10:00:00.000Z',
  messageId: 'm1',
  conversationId: 'c1',
  senderId: 'sender',
  kind: 'text',
  preview: 'secret plans',
  memberIds: ['sender', 'r1', 'r2'],
  pushAudienceIds: ['r1', 'r2'],
  senderName: 'Ada',
};

const titles = (ports: ReturnType<typeof setup>['ports']) =>
  [...ports.sender.sent, ...ports.webPush.sent].map((s) =>
    s.payload.type === 'call' ? 'call' : s.payload.title,
  );

describe('mentions', () => {
  it('a mentioned member is told "mentioned you", the others get the plain message', async () => {
    const { ports } = setup();

    await sendMessagePush(ports, { ...message, pushMentionIds: ['r1'] });

    const byToken = new Map(ports.sender.sent.map((s) => [s.token, s.payload]));
    expect(byToken.get('r1-phone')).toMatchObject({
      type: 'mention',
      channel: 'mentions',
      title: 'Ada mentioned you',
    });
    expect(byToken.get('r2-phone')).toMatchObject({ type: 'message', channel: 'messages', title: 'Ada' });
    // The web device of the same person gets the same words as their phone.
    expect(ports.webPush.sent[0]?.payload).toMatchObject({ type: 'mention' });
  });

  it('a mention reaches a member who muted the GROUP (in pushMentionIds, not in pushAudienceIds)', async () => {
    const { ports } = setup();

    await sendMessagePush(ports, { ...message, pushAudienceIds: ['r2'], pushMentionIds: ['r1'] });

    expect(ports.sender.sent.map((s) => s.token).sort()).toEqual(['r1-phone', 'r2-phone']);
  });

  it('mentions off, message on, and the member is in the audience: they are told it as a message', async () => {
    const { ports } = setup();
    ports.preferences.set('r1', { mention: false });

    await sendMessagePush(ports, { ...message, pushMentionIds: ['r1'] });

    expect(ports.sender.sent.find((s) => s.token === 'r1-phone')?.payload).toMatchObject({ type: 'message' });
  });

  it('mentions off and the member muted the group: they are told nothing', async () => {
    const { ports } = setup();
    ports.preferences.set('r1', { mention: false });

    await sendMessagePush(ports, { ...message, pushAudienceIds: ['r2'], pushMentionIds: ['r1'] });

    expect(ports.sender.sent.map((s) => s.token)).toEqual(['r2-phone']);
  });

  it('never tells the sender, even named in the mention list', async () => {
    const { ports } = setup();
    ports.devices.seed('sender', 'sender-phone');

    await sendMessagePush(ports, { ...message, pushAudienceIds: [], pushMentionIds: ['sender'] });

    expect(ports.sender.sent).toHaveLength(0);
  });
});

describe('preferences', () => {
  it('message off: that person gets no message push, the others do', async () => {
    const { ports } = setup();
    ports.preferences.set('r1', { message: false });

    await sendMessagePush(ports, message);

    expect(ports.sender.sent.map((s) => s.token)).toEqual(['r2-phone']);
    expect(ports.webPush.sent).toHaveLength(0); // the switch is the person's, so it holds for their web device too
  });

  it('hide-content: the body is "New message" for that person only, on FCM and Web Push alike', async () => {
    const { ports } = setup();
    ports.preferences.set('r1', { hideContent: true });

    await sendMessagePush(ports, message);

    const body = (payload: unknown) => (payload as { body: string }).body;
    expect(body(ports.sender.sent.find((s) => s.token === 'r1-phone')?.payload)).toBe('New message');
    expect(body(ports.webPush.sent[0]?.payload)).toBe('New message');
    expect(body(ports.sender.sent.find((s) => s.token === 'r2-phone')?.payload)).toBe('secret plans');
    expect(JSON.stringify(ports.webPush.sent)).not.toContain('secret plans');
  });

  it('hide-content also hides a mention', async () => {
    const { ports } = setup();
    ports.preferences.set('r1', { hideContent: true });

    await sendMessagePush(ports, { ...message, pushMentionIds: ['r1'] });

    expect(JSON.stringify(ports.sender.sent.find((s) => s.token === 'r1-phone'))).not.toContain(
      'secret plans',
    );
  });

  it('everyone switched off: nothing is sent, no device is read, and the event is still claimed', async () => {
    const { ports, events } = setup();
    ports.preferences.set('r1', { message: false });
    ports.preferences.set('r2', { message: false });

    const result = await sendMessagePush(ports, message);

    expect(result.ok).toBe(true);
    expect(ports.sender.sent).toHaveLength(0);
    expect(await events.has('e1', PUSH_HANDLER_NAME)).toEqual({ ok: true, value: true });
  });

  it('a failed preference read fails the record (retry) and does not claim: guessing would send what was switched off', async () => {
    const { ports, events } = setup();
    ports.preferences.fail = true;

    const result = await sendMessagePush(ports, message);

    expect(result.ok).toBe(false);
    expect(ports.sender.sent).toHaveLength(0);
    expect(await events.has('e1', PUSH_HANDLER_NAME)).toEqual({ ok: true, value: false });
  });

  it('does not read preferences for a person with an open socket', async () => {
    const { ports } = setup();
    ports.online.online.add('r1');
    ports.online.online.add('r2');
    ports.preferences.fail = true; // would fail the record if it were read

    const result = await sendMessagePush(ports, message);

    expect(result.ok).toBe(true);
  });
});

describe('collapse', () => {
  it('a message is tagged with its conversation, a mention, a reaction and a group each with their own', async () => {
    const { ports } = setup();
    await sendMessagePush(ports, { ...message, pushAudienceIds: ['r2'], pushMentionIds: ['r1'] });
    await sendMessagePush(ports, { ...message, eventId: 'e2', pushAudienceIds: ['r2'] });

    const tags = ports.sender.sent.map((s) => (s.payload.type === 'call' ? '' : s.payload.tag));
    expect(tags).toEqual(['mention:c1', 'c1', 'c1']);
  });
});

describe('added to a group', () => {
  const system: MessageSentEvent = {
    ...message,
    eventId: 'e3',
    kind: 'system',
    preview: '',
    pushAudienceIds: undefined as never,
    pushGroupAddedIds: ['r1'],
    conversationName: 'Team',
  };
  delete (system as { pushAudienceIds?: unknown }).pushAudienceIds;

  it('tells the added member, titled with the group, on the social channel', async () => {
    const { ports } = setup();

    await sendMessagePush(ports, system);

    expect(ports.sender.sent.map((s) => s.token)).toEqual(['r1-phone']);
    expect(ports.sender.sent[0]?.payload).toMatchObject({
      type: 'group_added',
      channel: 'social',
      title: 'Team',
      body: 'Ada added you to the group',
      tag: 'group:c1',
    });
  });

  it('social off: nothing', async () => {
    const { ports } = setup();
    ports.preferences.set('r1', { social: false });

    await sendMessagePush(ports, system);

    expect(titles(ports)).toEqual([]);
  });

  it('a system message that added nobody (a rename, a removal) tells nobody', async () => {
    const { ports } = setup();
    const rename = { ...system } as MessageSentEvent;
    delete (rename as { pushGroupAddedIds?: unknown }).pushGroupAddedIds;

    await sendMessagePush(ports, rename);

    expect(titles(ports)).toEqual([]);
  });
});

describe('reactions', () => {
  const reaction: ReactionAddedEvent = {
    type: 'ReactionAdded',
    eventId: 'x1',
    occurredAt: '2026-11-21T10:00:00.000Z',
    messageId: 'm1',
    conversationId: 'c1',
    reactorId: 'sender',
    recipientId: 'r1',
    reaction: 'heart',
    pushAudienceIds: ['r1'],
    reactorName: 'Rae',
  };

  it('is OFF by default: a reaction sends nothing until the person turns it on', async () => {
    const { ports, events } = setup();

    const result = await sendReactionPush(ports, reaction);

    expect(result.ok).toBe(true);
    expect(ports.sender.sent).toHaveLength(0);
    expect(await events.has('x1', PUSH_HANDLER_NAME)).toEqual({ ok: true, value: true });
  });

  it('switched on: tells the message owner, naming the reactor, on every device', async () => {
    const { ports } = setup();
    ports.preferences.set('r1', { reaction: true });

    await sendReactionPush(ports, reaction);

    expect(ports.sender.sent[0]?.payload).toMatchObject({
      type: 'reaction',
      channel: 'reactions',
      title: 'Rae',
      body: 'Reacted ❤️ to your message',
      tag: 'reaction:m1',
    });
    expect(ports.webPush.sent).toHaveLength(1);
  });

  it('tells nobody an event with no audience (muted, blocked, or from before D-193) or a self-reaction', async () => {
    const { ports } = setup();
    ports.preferences.set('r1', { reaction: true });

    await sendReactionPush(ports, { ...reaction, pushAudienceIds: [] });
    const legacy = { ...reaction } as ReactionAddedEvent;
    delete (legacy as { pushAudienceIds?: unknown }).pushAudienceIds;
    await sendReactionPush(ports, { ...legacy, eventId: 'x2' });
    await sendReactionPush(ports, { ...reaction, eventId: 'x3', reactorId: 'r1' });

    expect(ports.sender.sent).toHaveLength(0);
  });
});

describe('friend requests', () => {
  const friendship: FriendshipChangedEvent = {
    type: 'FriendshipChanged',
    eventId: 'f1',
    occurredAt: '2026-11-21T10:00:00.000Z',
    requestId: 'req1',
    fromUserId: 'sender',
    toUserId: 'r1',
    status: 'pending',
    deletedAt: null,
    fromDisplayName: 'Ada',
  };

  it('tells the person asked, naming the requester', async () => {
    const { ports } = setup();

    await sendFriendRequestPush(ports, friendship);

    expect(ports.sender.sent.map((s) => s.token)).toEqual(['r1-phone']);
    expect(ports.sender.sent[0]?.payload).toMatchObject({
      type: 'friend_request',
      channel: 'social',
      body: 'Ada sent you a friend request',
      data: { type: 'friend_request', requestId: 'req1', userId: 'sender' },
    });
  });

  it.each([
    ['accepted', { status: 'accepted' }],
    ['declined', { status: 'declined' }],
    ['cancelled (deleted)', { deletedAt: '2026-11-21T10:05:00.000Z' }],
  ])('is not news when the snapshot is %s', async (_name, change) => {
    const { ports, events } = setup();

    await sendFriendRequestPush(ports, { ...friendship, ...change });

    expect(ports.sender.sent).toHaveLength(0);
    expect(await events.has('f1', PUSH_HANDLER_NAME)).toEqual({ ok: true, value: false });
  });

  it('social off: nothing', async () => {
    const { ports } = setup();
    ports.preferences.set('r1', { social: false });

    await sendFriendRequestPush(ports, friendship);

    expect(ports.sender.sent).toHaveLength(0);
  });

  it('sends nothing to a person with an open socket, and is idempotent under (eventId, handler)', async () => {
    const { ports } = setup();
    ports.online.online.add('r1');
    await sendFriendRequestPush(ports, friendship);
    expect(ports.sender.sent).toHaveLength(0);

    ports.online.online.clear();
    await sendFriendRequestPush(ports, { ...friendship, eventId: 'f2' });
    await sendFriendRequestPush(ports, { ...friendship, eventId: 'f2' });
    expect(ports.sender.sent).toHaveLength(1);
  });
});
