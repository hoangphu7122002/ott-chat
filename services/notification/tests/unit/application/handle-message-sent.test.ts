import { describe, expect, it } from 'vitest';
import { fixedClock } from '@ott/kernel';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import { handleMessageSent } from '@notification/application/handle-message-sent.js';
import { HANDLER_NAME } from '@notification/application/ports.js';
import {
  FakeConversationMembership,
  FakeEventStore,
  FakeNotificationRepository,
} from '@notification/tests/unit/fakes.js';

const baseEvent: MessageSentEvent = {
  type: 'MessageSent',
  eventId: 'e1',
  occurredAt: '2026-09-25T10:00:00.000Z',
  messageId: 'm1',
  conversationId: 'c1',
  senderId: 'sender',
  kind: 'text',
  preview: 'hello',
};

function makeDeps(members: string[] = ['sender', 'r1', 'r2']) {
  return {
    events: new FakeEventStore(),
    membership: new FakeConversationMembership(new Map([['c1', members]])),
    notifications: new FakeNotificationRepository(),
    clock: fixedClock(new Date('2026-09-25T10:05:00.000Z')),
  };
}

describe('handleMessageSent', () => {
  it('creates a notification for every active recipient except the sender', async () => {
    const deps = makeDeps();

    const result = await handleMessageSent(deps, baseEvent);

    expect(result.ok).toBe(true);
    expect(deps.notifications.messageNotifications.map((n) => n.recipientId).sort()).toEqual(['r1', 'r2']);
    expect(deps.notifications.messageNotifications[0]?.preview).toBe('hello');
  });

  it('skips a duplicate delivery of the same event', async () => {
    const deps = makeDeps();

    await handleMessageSent(deps, baseEvent);
    const second = await handleMessageSent(deps, baseEvent);

    expect(second.ok).toBe(true);
    // Not four notifications (2 recipients x 2 deliveries) — just the first delivery's two.
    expect(deps.notifications.messageNotifications).toHaveLength(2);
  });

  it("claims under this consumer's own handler name", async () => {
    const deps = makeDeps();

    await handleMessageSent(deps, baseEvent);

    const duplicate = await deps.events.claim(baseEvent.eventId, HANDLER_NAME);
    expect(duplicate).toEqual({ ok: true, value: 'duplicate' });
  });

  it('D-121 — ignores a system message explicitly: no notification, nothing claimed', async () => {
    const deps = makeDeps();

    const result = await handleMessageSent(deps, { ...baseEvent, kind: 'system', preview: '' });

    expect(result.ok).toBe(true);
    expect(deps.notifications.messageNotifications).toHaveLength(0);
    expect(deps.events.size).toBe(0);
  });
});
