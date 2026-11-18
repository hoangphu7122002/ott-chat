import { appError, ErrorCode, err, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import {
  getAdminModeration,
  putModerationReview,
} from '@chat/adapters/inbound/http/handlers/admin-moderation.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import type { ModerationCursor, ModerationLog, ModerationLogEntry } from '@chat/application/ports.js';
import type { ModerationPageDto, ModerationReviewResultDto } from '@chat/contract/api/admin.js';
import type { Message } from '@chat/domain/message.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  FakeModerationReviewRepository,
  withTransaction,
} from '@chat/tests/unit/fakes.js';

const verifyAccessToken: VerifyAccessToken = async (token) => {
  if (token === 'admin-token') return ok({ userId: 'admin-1', email: 'admin@example.com' });
  if (token === 'user-token') return ok({ userId: 'user-1', email: 'user@example.com' });
  return err(appError(ErrorCode.Unauthorised, 'unknown token'));
};

const entry: ModerationLogEntry = {
  messageId: '0192f0a0-0000-7000-8000-000000000001',
  conversationId: '0192f0a0-0000-7000-8000-0000000000c1',
  conversationName: 'Nhóm A',
  senderId: '0192f0a0-0000-7000-8000-0000000000a1',
  senderName: 'An',
  body: 'original text',
  reason: 'tier2: harassment',
  sentAt: '2026-01-01 00:00:00+00',
  retractedAt: '2026-01-01 00:05:00.123456+00',
  review: null,
};

class FakeModerationLog implements ModerationLog {
  readonly calls: { limit: number; after: ModerationCursor | null }[] = [];
  next: ModerationCursor | null = null;
  list(limit: number, after: ModerationCursor | null) {
    this.calls.push({ limit, after });
    return Promise.resolve(ok({ items: [entry], next: this.next }));
  }
}

const makeDeps = (log: ModerationLog | null = new FakeModerationLog()): ChatDeps =>
  withTransaction({
    conversations: new FakeConversationRepository(),
    memberships: new FakeMembershipRepository(),
    messages: new FakeMessageRepository(),
    clock: fixedClock(new Date('2026-01-01T00:10:00.000Z')),
    verifyAccessToken,
    isAdmin: (userId: string) => Promise.resolve(ok(userId === 'admin-1')),
    ...(log === null ? {} : { moderationLog: log }),
  });

const request = (token: string | undefined, query: Record<string, string> = {}): HttpRequest => ({
  headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  params: {},
  query,
  body: undefined,
});

describe('getAdminModeration (D-126)', () => {
  it('401 without a token', async () => {
    const response = await getAdminModeration(makeDeps(), request(undefined));
    expect(response.status).toBe(401);
  });

  it('403 for a signed-in non-admin, and the log is never read', async () => {
    const log = new FakeModerationLog();
    const response = await getAdminModeration(makeDeps(log), request('user-token'));
    expect(response.status).toBe(403);
    expect(log.calls).toEqual([]);
  });

  it.each([{ limit: '0' }, { limit: '101' }, { limit: 'abc' }, { cursor: 'not-a-cursor' }])(
    '400 for bad query %j',
    async (query) => {
      const response = await getAdminModeration(makeDeps(), request('admin-token', query));
      expect(response.status).toBe(400);
    },
  );

  it('200: a page with ISO timestamps, default limit 50, no cursor', async () => {
    const log = new FakeModerationLog();
    const response = await getAdminModeration(makeDeps(log), request('admin-token'));

    expect(response.status).toBe(200);
    const body = response.body as ModerationPageDto;
    expect(body.items).toEqual([
      { ...entry, sentAt: '2026-01-01T00:00:00.000Z', retractedAt: '2026-01-01T00:05:00.123Z', review: null },
    ]);
    expect(body.nextCursor).toBeNull();
    expect(log.calls).toEqual([{ limit: 50, after: null }]);
  });

  it('200: nextCursor round-trips into the next call, limit honoured', async () => {
    const log = new FakeModerationLog();
    log.next = { retractedAt: entry.retractedAt, messageId: entry.messageId };
    const first = await getAdminModeration(makeDeps(log), request('admin-token', { limit: '1' }));
    const { nextCursor } = first.body as ModerationPageDto;
    expect(typeof nextCursor).toBe('string');

    log.next = null;
    const second = await getAdminModeration(
      makeDeps(log),
      request('admin-token', { limit: '1', cursor: nextCursor as string }),
    );
    expect(second.status).toBe(200);
    expect(log.calls[1]).toEqual({
      limit: 1,
      after: { retractedAt: entry.retractedAt, messageId: entry.messageId },
    });
  });

  it('500 when no moderation log is wired', async () => {
    const response = await getAdminModeration(makeDeps(null), request('admin-token'));
    expect(response.status).toBe(500);
  });
});

describe('putModerationReview (FR-7.3, D-152)', () => {
  const MESSAGE_ID = '0192f0a0-0000-7000-8000-000000000001';
  const retracted: Message = {
    id: MESSAGE_ID,
    conversationId: 'conv-1',
    senderId: 'sender-1',
    kind: { value: 'text' },
    body: 'original text',
    clientMsgId: 'c1',
    seq: 3,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    deletedAt: null,
    retractedAt: new Date('2026-01-01T00:05:00.000Z'),
    retractedBy: null,
    retractedReason: 'tier2: harassment',
  };

  const setup = (withReviews = true) => {
    const messages = new FakeMessageRepository([retracted]);
    const reviews = new FakeModerationReviewRepository(messages);
    const deps: ChatDeps = withTransaction({
      conversations: new FakeConversationRepository(),
      memberships: new FakeMembershipRepository(),
      messages,
      clock: fixedClock(new Date('2026-01-01T00:10:00.000Z')),
      verifyAccessToken,
      isAdmin: (userId: string) => Promise.resolve(ok(userId === 'admin-1')),
      ...(withReviews ? { moderationReviews: reviews } : {}),
    });
    return { deps, messages, reviews };
  };

  const put = (token: string | undefined, body: unknown, messageId = MESSAGE_ID): HttpRequest => ({
    headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
    params: { messageId },
    query: {},
    body,
  });

  it('401 without a token, 403 for a non-admin, and nothing is written', async () => {
    const { deps, reviews } = setup();
    expect((await putModerationReview(deps, put(undefined, { decision: 'approved' }))).status).toBe(401);
    expect((await putModerationReview(deps, put('user-token', { decision: 'approved' }))).status).toBe(403);
    expect(reviews.rows).toEqual([]);
  });

  it.each([
    ['an unknown decision', { decision: 'maybe' }],
    ['a rejection without a reason', { decision: 'rejected' }],
    ['an approval with a reason', { decision: 'approved', reason: 'other' }],
    ['no body', undefined],
  ])('400 for %s', async (_name, body) => {
    const { deps, reviews } = setup();
    const response = await putModerationReview(deps, put('admin-token', body));
    expect(response.status).toBe(400);
    expect(reviews.rows).toEqual([]);
  });

  it('400 for a messageId that is not an id', async () => {
    const { deps } = setup();
    const response = await putModerationReview(deps, put('admin-token', { decision: 'approved' }, 'nope'));
    expect(response.status).toBe(400);
  });

  it('404 for a message that is not a moderation retraction', async () => {
    const { deps } = setup();
    const other = '0192f0a0-0000-7000-8000-0000000000ff';
    const response = await putModerationReview(deps, put('admin-token', { decision: 'approved' }, other));
    expect(response.status).toBe(404);
  });

  it('200 approve: the review names the admin, the message stays retracted', async () => {
    const { deps, messages } = setup();
    const response = await putModerationReview(deps, put('admin-token', { decision: 'approved' }));

    expect(response.status).toBe(200);
    expect(response.body as ModerationReviewResultDto).toEqual({
      messageId: MESSAGE_ID,
      review: {
        decision: 'approved',
        reason: null,
        reviewerId: 'admin-1',
        decidedAt: '2026-01-01T00:10:00.000Z',
        restored: false,
      },
    });
    expect(messages.all()[0]?.retractedAt).not.toBeNull();
  });

  it('200 reject wrongRetraction: restored, and the answer says so', async () => {
    const { deps, messages } = setup();
    const response = await putModerationReview(
      deps,
      put('admin-token', { decision: 'rejected', reason: 'wrongRetraction' }),
    );

    expect(response.status).toBe(200);
    expect((response.body as ModerationReviewResultDto).review).toMatchObject({
      decision: 'rejected',
      reason: 'wrongRetraction',
      restored: true,
    });
    expect(messages.all()[0]?.retractedAt).toBeNull();
  });

  it('200 pending answers review: null', async () => {
    const { deps } = setup();
    await putModerationReview(deps, put('admin-token', { decision: 'approved' }));
    const response = await putModerationReview(deps, put('admin-token', { decision: 'pending' }));
    expect(response.status).toBe(200);
    expect((response.body as ModerationReviewResultDto).review).toBeNull();
  });

  it('500 when no review repository is wired', async () => {
    const { deps } = setup(false);
    const response = await putModerationReview(deps, put('admin-token', { decision: 'approved' }));
    expect(response.status).toBe(500);
  });
});
