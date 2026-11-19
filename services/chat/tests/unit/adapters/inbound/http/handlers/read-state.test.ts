import { appError, ErrorCode, err, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { putDeliveredPosition, putReadPosition } from '@chat/adapters/inbound/http/handlers/read-state.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  FakeReadStateRepository,
  withTransaction,
} from '@chat/tests/unit/fakes.js';

const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));

const verifyAccessToken: VerifyAccessToken = async (token) => {
  if (token === 'alice-token') return ok({ userId: 'user-1', email: 'alice@example.com' });
  if (token === 'bob-token') return ok({ userId: 'user-2', email: 'bob@example.com' });
  return err(appError(ErrorCode.Unauthorised, 'unknown token'));
};

function makeDeps(overrides: Partial<ChatDeps> = {}): ChatDeps {
  return withTransaction({
    conversations: new FakeConversationRepository(),
    memberships: new FakeMembershipRepository(),
    messages: new FakeMessageRepository(),
    clock,
    verifyAccessToken,
    ...overrides,
  });
}

function requestWith(overrides: Partial<HttpRequest> = {}): HttpRequest {
  return {
    headers: { authorization: 'Bearer alice-token' },
    params: { id: 'convo-1' },
    query: {},
    body: undefined,
    ...overrides,
  };
}

describe('putReadPosition', () => {
  it("moves the caller's read and delivered marks to the given seq, and returns 204", async () => {
    const memberships = new FakeMembershipRepository([
      {
        conversationId: 'convo-1',
        userId: 'user-1',
        role: { value: 'member' },
        joinedAtSeq: 0,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        deletedAt: null,
      },
    ]);
    const readState = new FakeReadStateRepository();
    const deps = makeDeps({ memberships, readState });

    const response = await putReadPosition(deps, requestWith({ body: { seq: 5 } }));

    expect(response.status).toBe(204);
    expect(readState.readMarks.get('convo-1:user-1')).toBe(5);
    expect(readState.deliveredMarks.get('convo-1:user-1')).toBe(5);
  });

  it('a lower seq changes nothing and still answers ok (idempotent, monotonic)', async () => {
    const memberships = new FakeMembershipRepository([
      {
        conversationId: 'convo-1',
        userId: 'user-1',
        role: { value: 'member' },
        joinedAtSeq: 0,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        deletedAt: null,
      },
    ]);
    const readState = new FakeReadStateRepository();
    const deps = makeDeps({ memberships, readState });

    await putReadPosition(deps, requestWith({ body: { seq: 10 } }));
    const response = await putReadPosition(deps, requestWith({ body: { seq: 3 } }));

    expect(response.status).toBe(204);
    expect(readState.readMarks.get('convo-1:user-1')).toBe(10);
    expect(readState.deliveredMarks.get('convo-1:user-1')).toBe(10);
  });

  it('the same seq twice is the same as once', async () => {
    const memberships = new FakeMembershipRepository([
      {
        conversationId: 'convo-1',
        userId: 'user-1',
        role: { value: 'member' },
        joinedAtSeq: 0,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        deletedAt: null,
      },
    ]);
    const readState = new FakeReadStateRepository();
    const deps = makeDeps({ memberships, readState });

    await putReadPosition(deps, requestWith({ body: { seq: 7 } }));
    const response = await putReadPosition(deps, requestWith({ body: { seq: 7 } }));

    expect(response.status).toBe(204);
    expect(readState.readMarks.get('convo-1:user-1')).toBe(7);
  });

  it("does not move a different membership's mark", async () => {
    const memberships = new FakeMembershipRepository([
      {
        conversationId: 'convo-1',
        userId: 'user-1',
        role: { value: 'member' },
        joinedAtSeq: 0,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        deletedAt: null,
      },
      {
        conversationId: 'convo-1',
        userId: 'user-2',
        role: { value: 'member' },
        joinedAtSeq: 0,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        deletedAt: null,
      },
    ]);
    const readState = new FakeReadStateRepository();
    const deps = makeDeps({ memberships, readState });

    await putReadPosition(deps, requestWith({ body: { seq: 5 } }));

    expect(readState.readMarks.get('convo-1:user-2')).toBeUndefined();
  });

  it('401s a request with no bearer token', async () => {
    const deps = makeDeps({ readState: new FakeReadStateRepository() });

    const response = await putReadPosition(deps, requestWith({ headers: {}, body: { seq: 5 } }));

    expect(response.status).toBe(401);
  });

  it('403s a caller who is not a member of the conversation', async () => {
    const memberships = new FakeMembershipRepository();
    const readState = new FakeReadStateRepository();
    const deps = makeDeps({ memberships, readState });

    const response = await putReadPosition(deps, requestWith({ body: { seq: 5 } }));

    expect(response.status).toBe(403);
  });

  it('400s a body with no seq', async () => {
    const deps = makeDeps({ readState: new FakeReadStateRepository() });

    const response = await putReadPosition(deps, requestWith({ body: {} }));

    expect(response.status).toBe(400);
  });

  it('answers not-implemented while readState is not configured, same as before this ticket', async () => {
    const deps = makeDeps();

    const response = await putReadPosition(deps, requestWith({ body: { seq: 5 } }));

    expect(response.status).toBe(500);
  });
});

describe('putDeliveredPosition (FR-3.7, D-165)', () => {
  const live = (userId: string) => ({
    conversationId: 'convo-1',
    userId,
    role: { value: 'member' as const },
    joinedAtSeq: 0,
    lastReadSeq: 0,
    lastDeliveredSeq: 0,
    deletedAt: null,
  });

  it("moves the caller's delivered mark and leaves the read mark alone, 204", async () => {
    const readState = new FakeReadStateRepository();
    const deps = makeDeps({ memberships: new FakeMembershipRepository([live('user-1')]), readState });

    const response = await putDeliveredPosition(deps, requestWith({ body: { seq: 5 } }));

    expect(response.status).toBe(204);
    expect(readState.deliveredMarks.get('convo-1:user-1')).toBe(5);
    expect(readState.readMarks.get('convo-1:user-1')).toBeUndefined();
  });

  it('a lower seq changes nothing and still answers 204', async () => {
    const readState = new FakeReadStateRepository();
    const deps = makeDeps({ memberships: new FakeMembershipRepository([live('user-1')]), readState });

    await putDeliveredPosition(deps, requestWith({ body: { seq: 10 } }));
    const response = await putDeliveredPosition(deps, requestWith({ body: { seq: 3 } }));

    expect(response.status).toBe(204);
    expect(readState.deliveredMarks.get('convo-1:user-1')).toBe(10);
  });

  it('401 without a token, 403 for a non-member, 400 for a body with no seq', async () => {
    const deps = makeDeps({ readState: new FakeReadStateRepository() });

    const noToken = await putDeliveredPosition(deps, requestWith({ headers: {}, body: { seq: 5 } }));
    const stranger = await putDeliveredPosition(deps, requestWith({ body: { seq: 5 } }));
    const noSeq = await putDeliveredPosition(deps, requestWith({ body: {} }));

    expect([noToken.status, stranger.status, noSeq.status]).toEqual([401, 403, 400]);
  });

  it('429s a caller over the chat.deliver limit and does not move the mark', async () => {
    const readState = new FakeReadStateRepository();
    const limiter = { take: async () => err(appError(ErrorCode.RateLimited, 'slow down')) };
    const deps = makeDeps({
      memberships: new FakeMembershipRepository([live('user-1')]),
      readState,
      limiter,
    });

    const response = await putDeliveredPosition(deps, requestWith({ body: { seq: 5 } }));

    expect(response.status).toBe(429);
    expect(readState.deliveredMarks.size).toBe(0);
  });
});
