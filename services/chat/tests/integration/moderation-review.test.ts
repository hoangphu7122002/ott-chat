import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createModerationLog } from '@chat/adapters/outbound/store/moderation-log.js';
import { createModerationReviewRepository } from '@chat/adapters/outbound/store/moderation-review-repository.js';
import { createSyncReader } from '@chat/adapters/outbound/store/sync-reader.js';
import { reviewModeration } from '@chat/application/review-moderation.js';
import { parseReviewVerdict } from '@chat/domain/moderation-review.js';
import {
  addTestMember,
  createTestGroupConversation,
  createTestMessage,
  createTestProfile,
  db,
  sql,
  testUserId,
} from './support.js';

const messages = createMessageRepository(db);
const reviews = createModerationReviewRepository(db);
const log = createModerationLog(db);
const sync = createSyncReader(db);
const ports = { messages, reviews, clock: { now: () => new Date() } };

/** A moderation retraction, written directly, as `moderation-log.test.ts` does. */
const retractByModeration = async (id: string, at: string, reason = 'tier2: harassment') => {
  await sql`update chat.messages
               set retracted_at = ${at}::timestamptz, retracted_by = null, retracted_reason = ${reason}
             where id = ${id}`;
};

/** `member` joins **before** the message: a membership's `joined_at_seq` is the head at joining (FR-4.3). */
const scenario = async (member?: string) => {
  const sender = await createTestProfile();
  const group = await createTestGroupConversation({ name: `Review-${testUserId()}` });
  if (member !== undefined) await addTestMember(group.id, member);
  const message = await createTestMessage(group.id, { senderId: sender.id, body: 'original words' });
  await retractByModeration(message.id, '2033-01-01T00:00:00.123456Z');
  return { sender, group, message };
};

const decide = async (messageId: string, decision: string, reason?: string, reviewerId = testUserId()) => {
  const verdict = parseReviewVerdict(decision, reason);
  if (!verdict.ok) throw new Error(verdict.error.message);
  const result = await reviewModeration(ports, { messageId, reviewerId, verdict: verdict.value });
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

const row = async (messageId: string) => {
  const rows = await sql<
    {
      retracted_at: string | null;
      retracted_by: string | null;
      retracted_reason: string | null;
      body: string;
      seq: string;
      changed_seq: string | null;
    }[]
  >`select retracted_at, retracted_by, retracted_reason, body, seq, changed_seq from chat.messages where id = ${messageId}`;
  const found = rows[0];
  if (found === undefined) throw new Error('no such message');
  return found;
};

const entryFor = async (messageId: string, conversationId: string) => {
  for (
    let after = null as { retractedAt: string; messageId: string } | null, guard = 0;
    guard < 500;
    guard += 1
  ) {
    const page = await log.list(100, after);
    if (!page.ok) throw new Error(page.error.message);
    const found = page.value.items.find((item) => item.messageId === messageId);
    if (found !== undefined) return found;
    if (page.value.next === null) return undefined;
    after = page.value.next;
    void conversationId;
  }
  throw new Error('paging did not terminate');
};

describe('moderation review (FR-7.3, D-152)', () => {
  it('approve appends a review row and leaves the retraction alone', async () => {
    const { message, group } = await scenario();
    const admin = testUserId();
    await decide(message.id, 'approved', undefined, admin);

    const after = await row(message.id);
    expect(after.retracted_at).not.toBeNull();
    expect(after.retracted_reason).toBe('tier2: harassment');

    const entry = await entryFor(message.id, group.id);
    expect(entry?.review).toMatchObject({
      decision: 'approved',
      reason: null,
      reviewerId: admin,
      restored: false,
    });
  });

  it('reject wrongRetraction clears retracted_*, keeps body and seq, and moves changed_seq', async () => {
    const { message } = await scenario();
    const before = await row(message.id);
    await decide(message.id, 'rejected', 'wrongRetraction');

    const after = await row(message.id);
    expect(after).toMatchObject({
      retracted_at: null,
      retracted_by: null,
      retracted_reason: null,
      body: 'original words',
    });
    expect(after.seq).toBe(before.seq);
    expect(Number(after.changed_seq)).toBeGreaterThan(Number(before.changed_seq ?? before.seq));
  });

  it('the restored message reaches an offline member through /sync with its body', async () => {
    const member = testUserId();
    const { message } = await scenario(member);
    const before = await row(message.id);
    const since = Math.max(Number(before.changed_seq ?? 0), Number(before.seq));

    await decide(message.id, 'rejected', 'wrongRetraction');

    const delta = await sync.messagesSince(member, since, 100);
    expect(delta.ok).toBe(true);
    if (!delta.ok) return;
    const entry = delta.value.find((e) => e.message.id === message.id);
    expect(entry?.message.retractedAt).toBeNull();
    expect(entry?.message.body).toBe('original words');
  });

  it('the log still lists a restored message, with the retraction as it was and the review', async () => {
    const { message, group } = await scenario();
    await decide(message.id, 'rejected', 'wrongRetraction');

    const entry = await entryFor(message.id, group.id);
    expect(entry).toBeDefined();
    expect(entry).toMatchObject({ reason: 'tier2: harassment', body: 'original words' });
    expect(new Date(entry?.retractedAt ?? '').toISOString()).toBe('2033-01-01T00:00:00.123Z');
    expect(entry?.review).toMatchObject({ decision: 'rejected', reason: 'wrongRetraction', restored: true });
  });

  it('approve after a restore retracts again; pending reads as not reviewed', async () => {
    const { message, group } = await scenario();
    await decide(message.id, 'rejected', 'wrongRetraction');
    await decide(message.id, 'approved');
    const hidden = await row(message.id);
    expect(hidden).toMatchObject({ retracted_by: null, retracted_reason: 'tier2: harassment' });
    expect(hidden.retracted_at).not.toBeNull();

    await decide(message.id, 'pending');
    const entry = await entryFor(message.id, group.id);
    expect(entry?.review).toBeNull();
  });

  it('the same verdict twice is one row', async () => {
    const { message } = await scenario();
    await decide(message.id, 'rejected', 'wrongRetraction');
    await decide(message.id, 'rejected', 'wrongRetraction');
    const rows = await sql`select 1 from chat.moderation_reviews where message_id = ${message.id}`;
    expect(rows).toHaveLength(1);
  });

  it('a failing effect rolls the audit row back with it', async () => {
    const ghost = uuidv7();
    const result = await reviews.record(
      {
        id: uuidv7(),
        messageId: ghost,
        reviewerId: testUserId(),
        verdict: { decision: 'rejected', reason: 'wrongRetraction' },
        restored: true,
        retractedAt: '2033-01-01T00:00:00Z',
        retractedReason: 'tier2',
        decidedAt: new Date(),
      },
      'restore',
      new Date(),
    );
    expect(result.ok).toBe(false);
    const rows = await sql`select 1 from chat.moderation_reviews where message_id = ${ghost}`;
    expect(rows).toHaveLength(0);
  });

  it("restore never touches a sender's own retraction", async () => {
    const sender = await createTestProfile();
    const group = await createTestGroupConversation();
    const message = await createTestMessage(group.id, { senderId: sender.id });
    await sql`update chat.messages set retracted_at = now(), retracted_by = ${sender.id} where id = ${message.id}`;

    await messages.restore(message.id);

    expect((await row(message.id)).retracted_by).toBe(sender.id);
  });

  it('latest answers the newest review, or null', async () => {
    const { message } = await scenario();
    const none = await reviews.latest(message.id);
    expect(none.ok && none.value).toBeNull();

    await decide(message.id, 'approved');
    await decide(message.id, 'rejected', 'other');
    const latest = await reviews.latest(message.id);
    expect(latest.ok && latest.value?.verdict).toEqual({ decision: 'rejected', reason: 'other' });
  });
});
