import { describe, expect, it } from 'vitest';
import { fixedClock } from '@ott/kernel';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import { handleMessageSent } from '@notification/application/handle-message-sent.js';
import { HANDLER_NAME } from '@notification/application/ports.js';
import { FakeNotificationRepository } from '@notification/tests/unit/fakes.js';

const baseEvent: MessageSentEvent = {
  type: 'MessageSent',
  eventId: 'e1',
  occurredAt: '2026-09-25T10:00:00.000Z',
  messageId: 'm1',
  conversationId: 'c1',
  senderId: 'sender',
  kind: 'text',
  preview: 'hello',
  memberIds: ['sender', 'r1', 'r2'],
};

function makeDeps() {
  return {
    notifications: new FakeNotificationRepository(),
    clock: fixedClock(new Date('2026-09-25T10:05:00.000Z')),
  };
}

describe('handleMessageSent', () => {
  it('creates a notification for every event-carried member except the sender (D-129)', async () => {
    const deps = makeDeps();

    const result = await handleMessageSent(deps, baseEvent);

    expect(result.ok).toBe(true);
    expect(deps.notifications.messageNotifications.map((n) => n.recipientId).sort()).toEqual(['r1', 'r2']);
    expect(deps.notifications.messageNotifications[0]?.preview).toBe('hello');
  });

  it('FR-5.13 — a mentioned member gets a mention notification instead of a message one, never both', async () => {
    const deps = makeDeps();

    const result = await handleMessageSent(deps, { ...baseEvent, mentionedUserIds: ['r2'] });

    expect(result.ok).toBe(true);
    const byRecipient = Object.fromEntries(
      deps.notifications.messageNotifications.map((n) => [n.recipientId, n.type]),
    );
    expect(byRecipient).toEqual({ r1: 'message', r2: 'mention' });
    expect(deps.notifications.messageNotifications).toHaveLength(2);
  });

  it('FR-5.13 — a mention of the sender, or of someone who is not a member, notifies nobody extra', async () => {
    const deps = makeDeps();

    await handleMessageSent(deps, { ...baseEvent, mentionedUserIds: ['sender', 'ghost'] });

    expect(deps.notifications.messageNotifications.map((n) => n.type)).toEqual(['message', 'message']);
  });

  it('an ordinary message notifies everyone with the message type', async () => {
    const deps = makeDeps();

    await handleMessageSent(deps, baseEvent);

    expect(deps.notifications.messageNotifications.every((n) => n.type === 'message')).toBe(true);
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

    expect(deps.notifications.hasClaimed(baseEvent.eventId, HANDLER_NAME)).toBe(true);
  });

  it('F1 — a write that fails leaves no claim, so the redelivery writes the notifications', async () => {
    const deps = makeDeps();
    deps.notifications.failNextWrite = { code: 'INTERNAL', message: 'db down' };

    const first = await handleMessageSent(deps, baseEvent);
    const retry = await handleMessageSent(deps, baseEvent);

    expect(first.ok).toBe(false); // the record goes back to SQS, not acknowledged
    expect(retry.ok).toBe(true);
    expect(deps.notifications.messageNotifications).toHaveLength(2);
  });

  it('D-121 — ignores a system message explicitly: no notification, nothing claimed', async () => {
    const deps = makeDeps();

    const result = await handleMessageSent(deps, { ...baseEvent, kind: 'system', preview: '' });

    expect(result.ok).toBe(true);
    expect(deps.notifications.messageNotifications).toHaveLength(0);
    expect(deps.notifications.claimedCount).toBe(0);
  });

  it('a conversation where the sender is the only member notifies nobody', async () => {
    const deps = makeDeps();

    const result = await handleMessageSent(deps, { ...baseEvent, memberIds: ['sender'] });

    expect(result.ok).toBe(true);
    expect(deps.notifications.messageNotifications).toHaveLength(0);
  });

  it('a thin event from before the cut-over (no memberIds) is acknowledged and ignored, not failed', async () => {
    const deps = makeDeps();
    const thin: MessageSentEvent = { ...baseEvent };
    delete (thin as { memberIds?: unknown }).memberIds;

    const result = await handleMessageSent(deps, thin);

    expect(result.ok).toBe(true);
    expect(deps.notifications.messageNotifications).toHaveLength(0);
  });
});
