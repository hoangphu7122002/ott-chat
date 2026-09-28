import { appError, ErrorCode, err, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { getConversationMedia, getMessageSearch } from '@chat/adapters/inbound/http/handlers/browse.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import type { ConversationBrowser } from '@chat/application/ports.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  withTransaction,
} from '@chat/tests/unit/fakes.js';

const verifyAccessToken: VerifyAccessToken = async (token) =>
  token === 'alice-token'
    ? ok({ userId: 'user-1', email: 'alice@example.com' })
    : err(appError(ErrorCode.Unauthorised, 'unknown token'));

const browse: ConversationBrowser = {
  mediaBefore: async () => ok([]),
  searchBefore: async () => ok([]),
};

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

const base: ChatDeps = withTransaction({
  conversations: new FakeConversationRepository(),
  memberships,
  messages: new FakeMessageRepository(),
  clock: fixedClock(new Date('2026-01-01T00:00:00.000Z')),
  verifyAccessToken,
});
const deps: ChatDeps = { ...base, browse };

const requestWith = (query: Record<string, string>, overrides: Partial<HttpRequest> = {}): HttpRequest => ({
  headers: { authorization: 'Bearer alice-token' },
  params: { id: 'convo-1' },
  query,
  body: undefined,
  ...overrides,
});

describe('GET /conversations/:id/media and /messages/search (D-123)', () => {
  it('answers 200 with an empty page for a member', async () => {
    const media = await getConversationMedia(deps, requestWith({ kind: 'video' }));
    const found = await getMessageSearch(deps, requestWith({ q: 'tran' }));
    expect(media).toEqual({ status: 200, body: { items: [], nextBeforeSeq: null } });
    expect(found).toEqual({ status: 200, body: { items: [], nextBeforeSeq: null } });
  });

  it('answers 403 to a non-member', async () => {
    const other = requestWith({ q: 'tran', kind: 'image' }, { params: { id: 'convo-2' } });
    expect((await getConversationMedia(deps, other)).status).toBe(403);
    expect((await getMessageSearch(deps, other)).status).toBe(403);
  });

  it('answers 400 without q or kind, and for a non-numeric cursor', async () => {
    expect((await getMessageSearch(deps, requestWith({}))).status).toBe(400);
    expect((await getConversationMedia(deps, requestWith({}))).status).toBe(400);
    expect((await getMessageSearch(deps, requestWith({ q: 'x', before: 'abc' }))).status).toBe(400);
  });

  it('answers 401 with no token', async () => {
    const response = await getMessageSearch(deps, requestWith({ q: 'x' }, { headers: {} }));
    expect(response.status).toBe(401);
  });

  it('answers 500, not a crash, where browse is not configured', async () => {
    expect((await getMessageSearch(base, requestWith({ q: 'x' }))).status).toBe(500);
    expect((await getConversationMedia(base, requestWith({ kind: 'image' }))).status).toBe(500);
  });
});
