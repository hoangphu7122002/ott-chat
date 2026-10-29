import { describe, expect, it } from 'vitest';
import { createIsAdmin } from '@chat/adapters/outbound/store/is-admin.js';
import { createModerationLog } from '@chat/adapters/outbound/store/moderation-log.js';
import type { ModerationCursor } from '@chat/application/ports.js';
import {
  createTestDirectConversation,
  createTestGroupConversation,
  createTestMessage,
  createTestProfile,
  db,
  sql,
  testUserId,
} from './support.js';

const log = createModerationLog(db);

/** Retracts a message directly: `by` null + a reason is moderation (FR-7.2), a user id is the sender's own (FR-5.6). */
const retract = async (id: string, at: string, by: string | null, reason: string | null): Promise<void> => {
  await sql`update chat.messages
               set retracted_at = ${at}::timestamptz, retracted_by = ${by}, retracted_reason = ${reason}
             where id = ${id}`;
};

/** A fresh conversation, so a test's rows are told apart from every other test's (D-90). */
const scenario = async () => {
  const sender = await createTestProfile();
  const group = await createTestGroupConversation({ name: `Mod-${testUserId()}` });
  return { sender, group };
};

/** The whole log, paged `size` at a time, keeping only the given conversations' rows. */
const walk = async (size: number, conversationIds: ReadonlySet<string>) => {
  const seen: { id: string; at: string }[] = [];
  let after: ModerationCursor | null = null;
  for (let guard = 0; guard < 500; guard += 1) {
    const page = await log.list(size, after);
    if (!page.ok) throw new Error(page.error.message);
    for (const item of page.value.items) {
      if (conversationIds.has(item.conversationId)) seen.push({ id: item.messageId, at: item.retractedAt });
    }
    if (page.value.next === null) return seen;
    after = page.value.next;
  }
  throw new Error('paging did not terminate');
};

describe('the moderation log (D-126)', () => {
  it('lists moderation retractions with the original body and the joined names', async () => {
    const { sender, group } = await scenario();
    const message = await createTestMessage(group.id, { senderId: sender.id, body: 'bad words' });
    await retract(message.id, '2031-01-01T00:00:00Z', null, 'tier2: harassment');

    const page = await log.list(100, null);
    expect(page.ok).toBe(true);
    if (!page.ok) return;
    const row = page.value.items.find((item) => item.messageId === message.id);
    expect(row).toMatchObject({
      conversationId: group.id,
      conversationName: group.name,
      senderId: sender.id,
      senderName: sender.displayName,
      body: 'bad words',
      reason: 'tier2: harassment',
    });
  });

  it('a direct conversation has a null name', async () => {
    const sender = await createTestProfile();
    const direct = await createTestDirectConversation();
    const message = await createTestMessage(direct.id, { senderId: sender.id });
    await retract(message.id, '2031-01-02T00:00:00Z', null, 'tier1');

    const page = await log.list(100, null);
    const row = page.ok ? page.value.items.find((item) => item.messageId === message.id) : undefined;
    expect(row).toBeDefined();
    expect(row?.conversationName).toBeNull();
  });

  it("excludes a sender's own retraction and unretracted messages", async () => {
    const { sender, group } = await scenario();
    const own = await createTestMessage(group.id, { senderId: sender.id });
    // An unretracted message: must not appear.
    await createTestMessage(group.id, { senderId: sender.id });
    const mod = await createTestMessage(group.id, { senderId: sender.id });
    await retract(own.id, '2031-01-03T00:00:00Z', sender.id, null);
    await retract(mod.id, '2031-01-03T00:00:01Z', null, 'tier2');

    const ids = (await walk(7, new Set([group.id]))).map((row) => row.id);
    expect(ids).toEqual([mod.id]);
  });

  it('orders by retracted_at descending, then id; pages with no gaps or duplicates', async () => {
    const { sender, group } = await scenario();
    const made: { id: string; at: string }[] = [];
    for (let i = 0; i < 7; i += 1) {
      const message = await createTestMessage(group.id, { senderId: sender.id });
      // Pairs share a timestamp, so the id tie-break and a page cut inside a tie are both exercised.
      const at = `2032-01-01T00:00:0${Math.floor(i / 2)}.123456Z`;
      await retract(message.id, at, null, 'tier2');
      made.push({ id: message.id, at });
    }
    const expected = [...made]
      .sort((a, b) => (a.at === b.at ? (a.id < b.id ? -1 : 1) : a.at < b.at ? 1 : -1))
      .map((row) => row.id);

    for (const size of [1, 2, 3, 100]) {
      const seen = (await walk(size, new Set([group.id]))).map((row) => row.id);
      expect(seen, `page size ${size}`).toEqual(expected);
    }
  });

  it('a soft-deleted message is not listed', async () => {
    const { sender, group } = await scenario();
    const message = await createTestMessage(group.id, { senderId: sender.id });
    await retract(message.id, '2031-01-04T00:00:00Z', null, 'tier2');
    await sql`update chat.messages set deleted_at = now() where id = ${message.id}`;

    expect(await walk(50, new Set([group.id]))).toEqual([]);
  });
});

describe('isAdmin over chat.users.is_admin (D-125, D-129)', () => {
  const isAdmin = createIsAdmin(db);

  it('true for a live row, false for revoked or missing', async () => {
    const [live, revoked, stranger] = await Promise.all([
      createTestProfile(),
      createTestProfile(),
      createTestProfile(),
    ]);
    await sql`update chat.users set is_admin = true, admin_at = now() where id = ${live.id}`;
    // Revoked: an AdminChanged with isAdmin false leaves the row, flag off.
    await sql`update chat.users set is_admin = false, admin_at = now() where id = ${revoked.id}`;

    const results = await Promise.all([isAdmin(live.id), isAdmin(revoked.id), isAdmin(stranger.id)]);
    expect(results.map((r) => r.ok && r.value)).toEqual([true, false, false]);
  });
});
