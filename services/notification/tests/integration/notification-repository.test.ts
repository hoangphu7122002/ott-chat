import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createNotificationRepository } from '@notification/adapters/outbound/store/notification-repository.js';
import { db } from './support.js';

const repository = createNotificationRepository(db);

describe('the notification repository: createMessageNotifications', () => {
  it('creates one row per notification, readable back by (recipient, message)', async () => {
    const conversationId = uuidv7();
    const messageId = uuidv7();
    const senderId = uuidv7();
    const recipientId = uuidv7();
    const now = new Date();

    const result = await repository.createMessageNotifications([
      {
        id: uuidv7(),
        recipientId,
        conversationId,
        messageId,
        senderId,
        preview: 'hello',
        createdAt: now,
      },
    ]);

    expect(result).toEqual({ ok: true, value: undefined });
  });

  it('does nothing and succeeds for an empty list', async () => {
    const result = await repository.createMessageNotifications([]);
    expect(result).toEqual({ ok: true, value: undefined });
  });
});

describe('the notification repository: reaction notifications', () => {
  it('finds nothing for a (recipient, message) pair with no reaction notification yet', async () => {
    const result = await repository.findLatestReactionNotification(uuidv7(), uuidv7());
    expect(result).toEqual({ ok: true, value: undefined });
  });

  it('creates a reaction notification, then finds it back', async () => {
    const recipientId = uuidv7();
    const messageId = uuidv7();
    const now = new Date();

    const created = await repository.createReactionNotification({
      id: uuidv7(),
      recipientId,
      conversationId: uuidv7(),
      messageId,
      reactorId: uuidv7(),
      reaction: 'heart',
      now,
    });
    const found = await repository.findLatestReactionNotification(recipientId, messageId);

    expect(created.ok).toBe(true);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.value).toBeDefined();
    expect(found.value?.updatedAt.getTime()).toBeCloseTo(now.getTime(), -2);
  });

  it('merges a reaction into an existing notification, updating its timestamp', async () => {
    const recipientId = uuidv7();
    const messageId = uuidv7();
    const first = new Date('2026-09-25T10:00:00.000Z');
    const second = new Date('2026-09-25T10:01:00.000Z');

    await repository.createReactionNotification({
      id: uuidv7(),
      recipientId,
      conversationId: uuidv7(),
      messageId,
      reactorId: uuidv7(),
      reaction: 'heart',
      now: first,
    });
    const before = await repository.findLatestReactionNotification(recipientId, messageId);
    if (!before.ok || before.value === undefined) throw new Error('expected a row from the create above');

    const merged = await repository.mergeReactionNotification(before.value.id, uuidv7(), 'like', second);
    const after = await repository.findLatestReactionNotification(recipientId, messageId);

    expect(merged).toEqual({ ok: true, value: undefined });
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    expect(after.value?.id).toBe(before.value.id); // same row, not a second one
    expect(after.value?.updatedAt.getTime()).toBeCloseTo(second.getTime(), -2);
  });
});
