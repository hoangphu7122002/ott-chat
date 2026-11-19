import { appError, err, ErrorCode, fixedClock, ok, uuidv7 } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { handleRequest, type HttpResponse, type VerifyAccessToken } from '@ott/platform/http';
import { chatApp } from '@chat/adapters/inbound/http/routes.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import type { Conversation } from '@chat/domain/conversation.js';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  withTransaction,
} from '@chat/tests/unit/fakes.js';
import {
  FakeBlockChecker,
  FakeCommonGroupsReader,
  FakeFriendshipChecker,
} from '@chat/tests/unit/people-fakes.js';

/** Release #11 B3 through the real router: the 403 BLOCKED envelope, and `?commonWith=`. */
const AN = '00000000-0000-7000-8000-00000000000a';
const BINH = '00000000-0000-7000-8000-00000000000b';
const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));

const verify: VerifyAccessToken = async (token) =>
  token === 'an'
    ? ok({ userId: AN, email: 'an@example.com' })
    : token === 'binh'
      ? ok({ userId: BINH, email: 'binh@example.com' })
      : err(appError(ErrorCode.Unauthorised, 'unknown token'));

const makeDeps = (overrides: Partial<ChatDeps> = {}): ChatDeps =>
  withTransaction({
    conversations: new FakeConversationRepository(),
    memberships: new FakeMembershipRepository(),
    messages: new FakeMessageRepository(),
    clock,
    verifyAccessToken: verify,
    ...overrides,
  });

const call = (
  deps: ChatDeps,
  as: string,
  method: string,
  path: string,
  extra: { body?: unknown; query?: Record<string, string> } = {},
): Promise<HttpResponse> =>
  handleRequest(chatApp, deps, {
    method,
    path: `/api/v1${path}`,
    headers: { authorization: `Bearer ${as}` },
    query: extra.query ?? {},
    body: extra.body,
  });

const BLOCKED_BODY = {
  error: { code: 'FORBIDDEN', message: 'not available between these users', detail: { reason: 'BLOCKED' } },
};

describe('a block, over HTTP (D-120)', () => {
  it('opening and sending in a direct conversation are 403 BLOCKED both ways, with the same body', async () => {
    const blocks = new FakeBlockChecker();
    // Friends first: a block is answered `BLOCKED` before friendship is asked (D-159).
    const deps = makeDeps({ blocks, friends: new FakeFriendshipChecker().befriend(AN, BINH) });
    const opened = await call(deps, 'an', 'POST', '/conversations', {
      body: { kind: 'direct', userId: BINH },
    });
    expect(opened.status).toBe(201);
    const id = (opened.body as { id: string }).id;

    blocks.block(BINH, AN);

    for (const [who, other] of [
      ['an', BINH],
      ['binh', AN],
    ] as const) {
      const open = await call(deps, who, 'POST', '/conversations', {
        body: { kind: 'direct', userId: other },
      });
      const sent = await call(deps, who, 'POST', `/conversations/${id}/messages`, {
        body: { kind: 'text', body: 'chào', clientMsgId: uuidv7() },
      });
      expect([open.status, open.body]).toEqual([403, BLOCKED_BODY]);
      expect([sent.status, sent.body]).toEqual([403, BLOCKED_BODY]);
    }
  });
});

const NOT_FRIENDS_BODY = {
  error: {
    code: 'FORBIDDEN',
    message: 'you can only message friends',
    detail: { reason: 'NOT_FRIENDS' },
  },
};

describe('friends only, over HTTP (D-159, BUG-001)', () => {
  it('POST /conversations { kind: direct } for a stranger is 403 NOT_FRIENDS', async () => {
    const deps = makeDeps({ blocks: new FakeBlockChecker(), friends: new FakeFriendshipChecker() });

    const opened = await call(deps, 'an', 'POST', '/conversations', {
      body: { kind: 'direct', userId: BINH },
    });

    expect([opened.status, opened.body]).toEqual([403, NOT_FRIENDS_BODY]);
  });

  it('a friend can be opened, and once unfriended the same conversation refuses a send', async () => {
    const friends = new FakeFriendshipChecker().befriend(AN, BINH);
    const deps = makeDeps({ blocks: new FakeBlockChecker(), friends });
    const opened = await call(deps, 'an', 'POST', '/conversations', {
      body: { kind: 'direct', userId: BINH },
    });
    expect(opened.status).toBe(201);
    const id = (opened.body as { id: string }).id;
    const send = () =>
      call(deps, 'an', 'POST', `/conversations/${id}/messages`, {
        body: { kind: 'text', body: 'chào', clientMsgId: uuidv7() },
      });
    expect((await send()).status).toBe(201);

    friends.unfriend(AN, BINH);

    const refused = await send();
    expect([refused.status, refused.body]).toEqual([403, NOT_FRIENDS_BODY]);
  });

  it('with no friendship check wired, opening a direct conversation answers 500, never opens', async () => {
    const deps = makeDeps({ blocks: new FakeBlockChecker() });
    const opened = await call(deps, 'an', 'POST', '/conversations', {
      body: { kind: 'direct', userId: BINH },
    });
    expect(opened.status).toBe(500);
  });
});

describe('GET /conversations?commonWith=', () => {
  const group: Conversation = {
    id: '0192f1a4-7b3c-7d2e-8f00-00000000c001',
    kind: { value: 'group' },
    directKey: null,
    groupName: { value: 'Lớp CO5185' },
    avatarUrl: null,
    ownerId: AN,
    createdAt: clock.now(),
    deletedAt: null,
  };

  it('returns the groups in common as ConversationDto[]', async () => {
    const conversations = new FakeConversationRepository([group]);
    conversations.seedMember(group.id, AN);
    const deps = makeDeps({
      conversations,
      commonGroups: new FakeCommonGroupsReader().seed(AN, BINH, [group.id]),
    });
    const response = await call(deps, 'an', 'GET', '/conversations', { query: { commonWith: BINH } });
    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      expect.objectContaining({ id: group.id, kind: 'group', name: 'Lớp CO5185', peerUserId: null }),
    ]);
  });

  it('400 for a non-UUID or for yourself; the plain list still works without it', async () => {
    const deps = makeDeps({ commonGroups: new FakeCommonGroupsReader() });
    expect((await call(deps, 'an', 'GET', '/conversations', { query: { commonWith: 'x' } })).status).toBe(
      400,
    );
    expect((await call(deps, 'an', 'GET', '/conversations', { query: { commonWith: AN } })).status).toBe(400);
    expect((await call(deps, 'an', 'GET', '/conversations')).status).toBe(200);
  });

  it('500 when the reader is not wired — never the unfiltered list', async () => {
    const response = await call(makeDeps(), 'an', 'GET', '/conversations', { query: { commonWith: BINH } });
    expect(response.status).toBe(500);
  });
});
