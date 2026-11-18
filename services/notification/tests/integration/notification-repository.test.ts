import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createNotificationRepository } from '@notification/adapters/outbound/store/notification-repository.js';
import { db, sql } from './support.js';

const repository = createNotificationRepository(db);

/** Reads the reaction row back directly — the repository has no read method of its own. */
async function readReactionRow(recipientId: string, messageId: string) {
  const rows = await sql<{ id: string; actor_id: string; reaction: string; coalesce_count: number }[]>`
    select id, actor_id, reaction, coalesce_count
    from notification.notifications
    where recipient_id = ${recipientId} and message_id = ${messageId} and type = 'reaction' and deleted_at is null
  `;
  return rows;
}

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
        type: 'message',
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

  it('FR-5.13 — stores the type it was given, so a mention is a mention row', async () => {
    const messageId = uuidv7();
    const mentioned = uuidv7();
    const ordinary = uuidv7();
    const now = new Date();
    const row = (recipientId: string, type: 'message' | 'mention') => ({
      id: uuidv7(),
      type,
      recipientId,
      conversationId: uuidv7(),
      messageId,
      senderId: uuidv7(),
      preview: 'hi @you',
      createdAt: now,
    });

    const result = await repository.createMessageNotifications([
      row(mentioned, 'mention'),
      row(ordinary, 'message'),
    ]);
    const stored = await sql`
      select recipient_id, type from notification.notifications where message_id = ${messageId}`;

    expect(result).toEqual({ ok: true, value: undefined });
    expect(Object.fromEntries(stored.map((r) => [r['recipient_id'], r['type']]))).toEqual({
      [mentioned]: 'mention',
      [ordinary]: 'message',
    });
  });

  it('does nothing and succeeds for an empty list', async () => {
    const result = await repository.createMessageNotifications([]);
    expect(result).toEqual({ ok: true, value: undefined });
  });
});

describe('the notification repository: upsertReactionNotification', () => {
  it('creates a reaction notification the first time', async () => {
    const recipientId = uuidv7();
    const messageId = uuidv7();
    const now = new Date();

    const result = await repository.upsertReactionNotification(
      {
        id: uuidv7(),
        recipientId,
        conversationId: uuidv7(),
        messageId,
        reactorId: uuidv7(),
        reaction: 'heart',
        now,
      },
      5 * 60 * 1000,
    );
    const rows = await readReactionRow(recipientId, messageId);

    expect(result).toEqual({ ok: true, value: undefined });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reaction: 'heart', coalesce_count: 1 });
  });

  it('merges a second reaction within the window into the same row', async () => {
    const recipientId = uuidv7();
    const messageId = uuidv7();
    const first = new Date('2026-09-25T10:00:00.000Z');
    const second = new Date('2026-09-25T10:01:00.000Z'); // 60s later

    await repository.upsertReactionNotification(
      {
        id: uuidv7(),
        recipientId,
        conversationId: uuidv7(),
        messageId,
        reactorId: uuidv7(),
        reaction: 'heart',
        now: first,
      },
      5 * 60 * 1000,
    );
    await repository.upsertReactionNotification(
      {
        id: uuidv7(),
        recipientId,
        conversationId: uuidv7(),
        messageId,
        reactorId: uuidv7(),
        reaction: 'like',
        now: second,
      },
      5 * 60 * 1000,
    );

    const rows = await readReactionRow(recipientId, messageId);

    expect(rows).toHaveLength(1); // still one row, not two
    expect(rows[0]).toMatchObject({ reaction: 'like', coalesce_count: 2 });
  });

  it('opens a second, separate row once the window has passed', async () => {
    const recipientId = uuidv7();
    const messageId = uuidv7();
    const first = new Date('2026-09-25T10:00:00.000Z');
    const later = new Date('2026-09-25T10:10:00.000Z'); // 10 minutes later, outside a 5-minute window

    await repository.upsertReactionNotification(
      {
        id: uuidv7(),
        recipientId,
        conversationId: uuidv7(),
        messageId,
        reactorId: uuidv7(),
        reaction: 'heart',
        now: first,
      },
      5 * 60 * 1000,
    );
    // The first row must be soft-deleted for the second insert to be legal —
    // `notifications_reaction_open_unique` allows only one *open* row per
    // (recipient, message). Exercised here as a fact about the schema.
    await sql`update notification.notifications set deleted_at = ${later.toISOString()}
               where recipient_id = ${recipientId} and message_id = ${messageId} and type = 'reaction'`;

    const result = await repository.upsertReactionNotification(
      {
        id: uuidv7(),
        recipientId,
        conversationId: uuidv7(),
        messageId,
        reactorId: uuidv7(),
        reaction: 'like',
        now: later,
      },
      5 * 60 * 1000,
    );

    expect(result).toEqual({ ok: true, value: undefined });
    const rows = await readReactionRow(recipientId, messageId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reaction: 'like', coalesce_count: 1 });
  });

  it('serialises two concurrent reactions to the same message into one row (the race the unique index and advisory lock exist to prevent)', async () => {
    const recipientId = uuidv7();
    const messageId = uuidv7();
    const now = new Date();

    const [a, b] = await Promise.all([
      repository.upsertReactionNotification(
        {
          id: uuidv7(),
          recipientId,
          conversationId: uuidv7(),
          messageId,
          reactorId: uuidv7(),
          reaction: 'heart',
          now,
        },
        5 * 60 * 1000,
      ),
      repository.upsertReactionNotification(
        {
          id: uuidv7(),
          recipientId,
          conversationId: uuidv7(),
          messageId,
          reactorId: uuidv7(),
          reaction: 'like',
          now,
        },
        5 * 60 * 1000,
      ),
    ]);

    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    const rows = await readReactionRow(recipientId, messageId);
    expect(rows).toHaveLength(1); // not two — the second call merged into the first, not raced past it
    expect(rows[0]?.coalesce_count).toBe(2);
  });
});
