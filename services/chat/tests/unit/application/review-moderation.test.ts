import { appError, ErrorCode } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { reviewModeration } from '@chat/application/review-moderation.js';
import type { Message } from '@chat/domain/message.js';
import { parseReviewVerdict } from '@chat/domain/moderation-review.js';
import { FakeMessageRepository, FakeModerationReviewRepository } from '@chat/tests/unit/fakes.js';

const NOW = new Date('2026-11-18T10:00:00.000Z');
const RETRACTED_AT = new Date('2026-11-18T09:00:00.000Z');
const ADMIN = '00000000-0000-4000-8000-0000000000ad';
const SENDER = '00000000-0000-4000-8000-00000000000a';

const message = (over: Partial<Message> = {}): Message => ({
  id: 'msg-1',
  conversationId: 'conv-1',
  senderId: SENDER,
  kind: { value: 'text' },
  body: 'original words',
  clientMsgId: 'client-1',
  seq: 7,
  createdAt: new Date('2026-11-18T08:00:00.000Z'),
  deletedAt: null,
  retractedAt: RETRACTED_AT,
  retractedBy: null,
  retractedReason: 'tier2: harassment',
  ...over,
});

const setup = (seed: Message[] = [message()]) => {
  const messages = new FakeMessageRepository(seed);
  const reviews = new FakeModerationReviewRepository(messages);
  return { messages, reviews, ports: { messages, reviews, clock: { now: () => NOW } } };
};

const verdict = (decision: string, reason?: string) => {
  const parsed = parseReviewVerdict(decision, reason);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
};

const review = (
  ports: ReturnType<typeof setup>['ports'],
  decision: string,
  reason?: string,
  messageId = 'msg-1',
) => reviewModeration(ports, { messageId, reviewerId: ADMIN, verdict: verdict(decision, reason) });

const stored = (s: ReturnType<typeof setup>) => s.messages.all()[0] as Message;

describe('reviewModeration (FR-7.3, D-152)', () => {
  it('approve records who decided and leaves the message retracted', async () => {
    const s = setup();
    const result = await review(s.ports, 'approved');

    expect(result.ok).toBe(true);
    expect(s.reviews.effects).toEqual(['none']);
    expect(s.reviews.rows[0]).toMatchObject({
      messageId: 'msg-1',
      reviewerId: ADMIN,
      restored: false,
      retractedReason: 'tier2: harassment',
      retractedAt: RETRACTED_AT.toISOString(),
      decidedAt: NOW,
    });
    expect(stored(s).retractedAt).not.toBeNull();
  });

  it('reject "wrongRetraction" restores the message: retracted_* cleared, body kept', async () => {
    const s = setup();
    const result = await review(s.ports, 'rejected', 'wrongRetraction');

    expect(result.ok).toBe(true);
    expect(s.reviews.effects).toEqual(['restore']);
    expect(stored(s)).toMatchObject({
      body: 'original words',
      seq: 7,
      retractedAt: null,
      retractedBy: null,
      retractedReason: null,
    });
    expect(s.reviews.rows[0]).toMatchObject({ restored: true, retractedReason: 'tier2: harassment' });
  });

  it.each(['needsReview', 'wrongReason', 'other'])(
    'reject "%s" is recorded but does not restore',
    async (reason) => {
      const s = setup();
      const result = await review(s.ports, 'rejected', reason);

      expect(result.ok).toBe(true);
      expect(s.reviews.effects).toEqual(['none']);
      expect(stored(s).retractedAt).not.toBeNull();
    },
  );

  it('the same verdict twice writes one row (idempotent)', async () => {
    const s = setup();
    const first = await review(s.ports, 'rejected', 'wrongRetraction');
    const second = await review(s.ports, 'rejected', 'wrongRetraction');

    expect(s.reviews.rows).toHaveLength(1);
    expect(second).toEqual(first);
  });

  it('approving a restored message retracts it again with the original reason', async () => {
    const s = setup();
    await review(s.ports, 'rejected', 'wrongRetraction');
    const result = await review(s.ports, 'approved');

    expect(result.ok).toBe(true);
    expect(s.reviews.effects).toEqual(['restore', 'retract']);
    expect(stored(s)).toMatchObject({
      retractedBy: null,
      retractedReason: 'tier2: harassment',
      retractedAt: NOW,
    });
    expect(s.reviews.rows).toHaveLength(2);
    expect(s.reviews.rows[1]?.retractedAt).toBe(RETRACTED_AT.toISOString());
  });

  it('withdrawing a restoring review (pending) reverses the restore', async () => {
    const s = setup();
    await review(s.ports, 'rejected', 'wrongRetraction');
    await review(s.ports, 'pending');

    expect(s.reviews.effects).toEqual(['restore', 'retract']);
    expect(stored(s).retractedReason).toBe('tier2: harassment');
  });

  it('changing a restoring rejection to another rejection retracts it again', async () => {
    const s = setup();
    await review(s.ports, 'rejected', 'wrongRetraction');
    await review(s.ports, 'rejected', 'needsReview');
    expect(s.reviews.effects).toEqual(['restore', 'retract']);
  });

  it('changing a non-restoring review to a restoring one restores', async () => {
    const s = setup();
    await review(s.ports, 'approved');
    await review(s.ports, 'rejected', 'wrongRetraction');
    expect(s.reviews.effects).toEqual(['none', 'restore']);
    expect(stored(s).retractedAt).toBeNull();
  });

  it("NOT_FOUND for a sender's own retraction, and nothing is written", async () => {
    const s = setup([message({ retractedBy: SENDER, retractedReason: null })]);
    const result = await review(s.ports, 'rejected', 'wrongRetraction');

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ErrorCode.NotFound);
    expect(s.reviews.rows).toEqual([]);
    expect(stored(s).retractedBy).toBe(SENDER);
  });

  it('NOT_FOUND for a message that was never retracted, a deleted one and an unknown id', async () => {
    const live = setup([message({ retractedAt: null, retractedReason: null })]);
    const deleted = setup([message({ deletedAt: NOW })]);
    for (const [s, id] of [
      [live, 'msg-1'],
      [deleted, 'msg-1'],
      [live, 'nope'],
    ] as const) {
      const result = await review(s.ports, 'approved', undefined, id);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe(ErrorCode.NotFound);
      expect(s.reviews.rows).toEqual([]);
    }
  });

  it('a restored message the sender then retracts is no longer reviewable', async () => {
    const s = setup();
    await review(s.ports, 'rejected', 'wrongRetraction');
    await s.messages.retract('msg-1', SENDER, null, NOW);

    const result = await review(s.ports, 'approved');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ErrorCode.NotFound);
  });

  it('a failed record surfaces its error and leaves the message untouched', async () => {
    const s = setup();
    s.reviews.failNext = appError(ErrorCode.Internal, 'db down');
    const result = await review(s.ports, 'rejected', 'wrongRetraction');

    expect(result.ok).toBe(false);
    expect(stored(s).retractedAt).not.toBeNull();
    expect(s.reviews.rows).toEqual([]);
  });
});
