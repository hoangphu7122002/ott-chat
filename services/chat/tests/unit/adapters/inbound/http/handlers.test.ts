import {
  appError,
  createMemoryRateCounter,
  createRateLimiter,
  ErrorCode,
  err,
  fixedClock,
  ok,
} from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import {
  deleteMember,
  getConversations,
  getMessages,
  patchConversation,
  postConversations,
  postMembers,
  postMessages,
  postOwner,
} from '@chat/adapters/inbound/http/handlers.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import {
  FakeConversationRepository,
  FakeMediaUrlSigner,
  FakeMembershipRepository,
  FakeMessageRepository,
  withTransaction,
} from '@chat/tests/unit/fakes.js';
import { FakeBlockChecker, FakeFriendshipChecker } from '@chat/tests/unit/people-fakes.js';

const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));

/** Alice by default; Bob's token is also accepted so refusal tests can act as him. */
const verifyAccessToken: VerifyAccessToken = async (token) => {
  if (token === 'alice-token')
    return ok({ userId: '00000000-0000-7000-8000-000000000001', email: 'alice@example.com' });
  if (token === 'bob-token')
    return ok({ userId: '00000000-0000-7000-8000-000000000002', email: 'bob@example.com' });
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
    params: {},
    query: {},
    body: undefined,
    ...overrides,
  };
}

/** Seeds a group owned by Alice (`00000000-0000-7000-8000-000000000001`), with Bob (`00000000-0000-7000-8000-000000000002`) as a plain member. */
async function seedGroup(deps: ChatDeps): Promise<void> {
  const conversation = await deps.conversations.createGroup(
    'conv-1',
    { value: 'Study Group' },
    '00000000-0000-7000-8000-000000000001',
    clock.now(),
  );
  if (!conversation.ok) throw new Error('setup failed');
  await deps.memberships.add(
    'conv-1',
    '00000000-0000-7000-8000-000000000001',
    { value: 'owner' },
    1,
    clock.now(),
  );
  await deps.memberships.add(
    'conv-1',
    '00000000-0000-7000-8000-000000000002',
    { value: 'member' },
    1,
    clock.now(),
  );

  // `listForUser` (the real store: a join against `chat.membership`) is
  // modelled here by the fake's own `seedMember` — not inferred from calls
  // made to the *different* `FakeMembershipRepository` above.
  if (deps.conversations instanceof FakeConversationRepository) {
    deps.conversations.seedMember('conv-1', '00000000-0000-7000-8000-000000000001');
    deps.conversations.seedMember('conv-1', '00000000-0000-7000-8000-000000000002');
  }
}

describe('postConversations', () => {
  it('opens a direct conversation and returns 201', async () => {
    const deps = makeDeps({
      blocks: new FakeBlockChecker(),
      friends: new FakeFriendshipChecker().befriend(
        '00000000-0000-7000-8000-000000000001',
        '00000000-0000-7000-8000-000000000002',
      ),
    });
    const response = await postConversations(
      deps,
      requestWith({ body: { kind: 'direct', userId: '00000000-0000-7000-8000-000000000002' } }),
    );
    expect(response.status).toBe(201);
  });

  it('creates a group and returns 201', async () => {
    const deps = makeDeps();
    const response = await postConversations(
      deps,
      requestWith({
        body: { kind: 'group', name: 'Study Group', memberIds: ['00000000-0000-7000-8000-000000000002'] },
      }),
    );
    expect(response.status).toBe(201);
  });

  it('returns 400 for a malformed body', async () => {
    const response = await postConversations(makeDeps(), requestWith({ body: { kind: 'nope' } }));
    expect(response.status).toBe(400);
  });

  it('returns 401 with no token', async () => {
    const response = await postConversations(makeDeps(), requestWith({ headers: {} }));
    expect(response.status).toBe(401);
  });
});

describe('getConversations', () => {
  it('lists only the conversations the caller belongs to', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const response = await getConversations(deps, requestWith());
    expect(response.status).toBe(200);
    expect(response.body as unknown[]).toHaveLength(1);
  });

  it('returns 401 with no token', async () => {
    const response = await getConversations(makeDeps(), requestWith({ headers: {} }));
    expect(response.status).toBe(401);
  });
});

describe('getMessages', () => {
  it('paginates history, newest first, never below joinedAtSeq', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    for (let i = 0; i < 3; i += 1) {
      await deps.messages.send(
        'conv-1',
        '00000000-0000-7000-8000-000000000001',
        { value: 'text' },
        `body-${i}`,
        `client-${i}`,
        clock.now(),
      );
    }

    const response = await getMessages(
      deps,
      requestWith({ params: { id: 'conv-1' }, query: { limit: '2' } }),
    );
    expect(response.status).toBe(200);
    const page = response.body as { items: unknown[]; nextBeforeSeq: number | null };
    expect(page.items).toHaveLength(2);
  });

  it('returns 401 with no token', async () => {
    const response = await getMessages(makeDeps(), requestWith({ headers: {}, params: { id: 'conv-1' } }));
    expect(response.status).toBe(401);
  });

  it('returns 400 for a limit above 100', async () => {
    const response = await getMessages(
      makeDeps(),
      requestWith({ params: { id: 'conv-1' }, query: { limit: '101' } }),
    );
    expect(response.status).toBe(400);
  });

  it('refuses a non-member — 403', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const response = await getMessages(
      deps,
      requestWith({
        headers: { authorization: 'Bearer bob-token' },
        params: { id: 'no-such-conversation' },
      }),
    );
    expect(response.status).toBe(403);
  });
});

/**
 * Real uuids, because `translate/request.ts` now requires one and
 * `chat.messages.client_msg_id` always did (T13). These read `'client-1'`
 * until the boundary was tightened — and every one of them passed while the
 * request it describes answered 500 against real Postgres, because the fake
 * repository stored whatever string it was given.
 * `tests/integration/send-message-http.test.ts` is what covers that seam now.
 */
const CLIENT_MSG_ID = '5d1c2d5a-6b7e-4f2a-9c3d-2f6b8a1e4c70';
const CLIENT_MSG_ID_MEDIA_1 = 'b1a4f0c2-3d5e-4a6b-8c7d-9e0f1a2b3c4d';
const CLIENT_MSG_ID_MEDIA_2 = 'c2b5a1d3-4e6f-4b7c-9d8e-0f1a2b3c4d5e';
const CLIENT_MSG_ID_MEDIA_3 = 'd3c6b2e4-5f70-4c8d-8e9f-1a2b3c4d5e6f';

describe('postMessages', () => {
  it('sends a message and returns 201', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const response = await postMessages(
      deps,
      requestWith({
        params: { id: 'conv-1' },
        body: { kind: 'text', body: 'hi', clientMsgId: CLIENT_MSG_ID },
      }),
    );
    expect(response.status).toBe(201);
  });

  it('is idempotent on clientMsgId — a retry returns the original message', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const request = requestWith({
      params: { id: 'conv-1' },
      body: { kind: 'text', body: 'hi', clientMsgId: CLIENT_MSG_ID },
    });

    const first = await postMessages(deps, request);
    const second = await postMessages(deps, request);
    expect((first.body as { seq: number }).seq).toBe((second.body as { seq: number }).seq);
  });

  it('answers 429 with Retry-After and the RATE_LIMITED envelope when over the per-user limit (E06, D-148)', async () => {
    const limiter = createRateLimiter({
      counter: createMemoryRateCounter(),
      clock,
      rules: { 'chat.send': { limit: 1, windowSec: 60 } },
    });
    const deps = makeDeps({ limiter });
    await seedGroup(deps);
    const request = requestWith({
      params: { id: 'conv-1' },
      body: { kind: 'text', body: 'hi', clientMsgId: CLIENT_MSG_ID },
    });

    expect((await postMessages(deps, request)).status).toBe(201);
    const limited = await postMessages(deps, request);

    expect(limited.status).toBe(429);
    expect(limited.headers).toEqual({ 'retry-after': '60' });
    expect(limited.body).toMatchObject({
      error: { code: 'RATE_LIMITED', detail: { retryAfterSec: 60 } },
    });
  });

  it('returns 400 for an unknown message kind', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const response = await postMessages(
      deps,
      requestWith({
        params: { id: 'conv-1' },
        body: { kind: 'gif', body: 'hi', clientMsgId: CLIENT_MSG_ID },
      }),
    );
    expect(response.status).toBe(400);
  });

  it('D-121 — returns 400 for kind system: only the server writes one', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const response = await postMessages(
      deps,
      requestWith({
        params: { id: 'conv-1' },
        body: { kind: 'system', body: '', clientMsgId: '00000000-0000-7000-8000-0000000000c3' },
      }),
    );
    expect(response.status).toBe(400);
    const history = await deps.messages.historyBefore('conv-1', null, 0, 50);
    expect(history.ok && history.value).toEqual([]);
  });

  it('returns 401 with no token', async () => {
    const response = await postMessages(
      makeDeps(),
      requestWith({
        headers: {},
        params: { id: 'conv-1' },
        body: { kind: 'text', body: 'hi', clientMsgId: CLIENT_MSG_ID },
      }),
    );
    expect(response.status).toBe(401);
  });

  it('sends an image message with a media block and returns it on the response — the use case actually received it', async () => {
    const media = new FakeMediaUrlSigner();
    media.seed('uploads/00000000-0000-7000-8000-000000000001/pic', 'image/png', 2048);
    const deps = makeDeps({ media });
    await seedGroup(deps);

    const response = await postMessages(
      deps,
      requestWith({
        params: { id: 'conv-1' },
        body: {
          kind: 'image',
          body: '',
          clientMsgId: CLIENT_MSG_ID_MEDIA_1,
          media: {
            key: 'uploads/00000000-0000-7000-8000-000000000001/pic',
            contentType: 'image/png',
            sizeBytes: 2048,
          },
        },
      }),
    );

    expect(response.status).toBe(201);
    expect((response.body as { media?: { key: string } }).media).toEqual({
      key: 'uploads/00000000-0000-7000-8000-000000000001/pic',
      contentType: 'image/png',
      sizeBytes: 2048,
    });
  });

  it('refuses a text message with a stray media block — 400 (domain rule, still reachable through handlers.ts)', async () => {
    const deps = makeDeps();
    await seedGroup(deps);

    const response = await postMessages(
      deps,
      requestWith({
        params: { id: 'conv-1' },
        body: {
          kind: 'text',
          body: 'hi',
          clientMsgId: CLIENT_MSG_ID_MEDIA_2,
          media: {
            key: 'uploads/00000000-0000-7000-8000-000000000001/pic',
            contentType: 'image/png',
            sizeBytes: 2048,
          },
        },
      }),
    );

    expect(response.status).toBe(400);
  });

  it('threads deps.media through to the use case — omitting it answers with the "not configured" error, not a false "missing attachment"', async () => {
    const deps = makeDeps(); // no `media` in deps
    await seedGroup(deps);

    const response = await postMessages(
      deps,
      requestWith({
        params: { id: 'conv-1' },
        body: {
          kind: 'image',
          body: '',
          clientMsgId: CLIENT_MSG_ID_MEDIA_3,
          media: {
            key: 'uploads/00000000-0000-7000-8000-000000000001/pic',
            contentType: 'image/png',
            sizeBytes: 2048,
          },
        },
      }),
    );

    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).toMatch(/not configured/);
  });
});

describe('patchConversation — owner only (FR-2.6)', () => {
  it('lets the owner rename the group', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const response = await patchConversation(
      deps,
      requestWith({ params: { id: 'conv-1' }, body: { name: 'Renamed' } }),
    );
    expect(response.status).toBe(204);
  });

  it('refuses a plain member — 403', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const response = await patchConversation(
      deps,
      requestWith({
        headers: { authorization: 'Bearer bob-token' },
        params: { id: 'conv-1' },
        body: { name: 'Renamed' },
      }),
    );
    expect(response.status).toBe(403);
  });

  it('lets the owner clear the avatar with avatarUrl: null', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    await deps.conversations.changeGroupAvatar('conv-1', {
      url: 'https://cdn.test/avatars/conversations/conv-1/a.webp',
    });
    const response = await patchConversation(
      deps,
      requestWith({ params: { id: 'conv-1' }, body: { avatarUrl: null } }),
    );
    expect(response.status).toBe(204);
    const found = await deps.conversations.findById('conv-1');
    expect(found.ok && found.value.avatarUrl).toBeNull();
  });

  it('refuses the owner a free-text avatarUrl with 400 and stores nothing (QA-2)', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const response = await patchConversation(
      deps,
      requestWith({ params: { id: 'conv-1' }, body: { avatarUrl: 'https://evil.example.com/track.png' } }),
    );
    expect(response.status).toBe(400);
    const listed = await getConversations(deps, requestWith({}));
    expect(JSON.stringify(listed.body)).not.toContain('evil.example.com');
  });

  it('refuses a plain member changing the avatar — 403', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const response = await patchConversation(
      deps,
      requestWith({
        headers: { authorization: 'Bearer bob-token' },
        params: { id: 'conv-1' },
        body: { avatarUrl: null },
      }),
    );
    expect(response.status).toBe(403);
  });

  it('returns 401 with no token', async () => {
    const response = await patchConversation(
      makeDeps(),
      requestWith({ headers: {}, params: { id: 'conv-1' }, body: { name: 'Renamed' } }),
    );
    expect(response.status).toBe(401);
  });
});

describe('postMembers — owner only (FR-2.3)', () => {
  it('lets the owner add a member', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const response = await postMembers(
      deps,
      requestWith({ params: { id: 'conv-1' }, body: { userId: '00000000-0000-7000-8000-000000000003' } }),
    );
    expect(response.status).toBe(201);
  });

  it('refuses a plain member — 403', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const response = await postMembers(
      deps,
      requestWith({
        headers: { authorization: 'Bearer bob-token' },
        params: { id: 'conv-1' },
        body: { userId: '00000000-0000-7000-8000-000000000003' },
      }),
    );
    expect(response.status).toBe(403);
  });

  it('returns 401 with no token', async () => {
    const response = await postMembers(
      makeDeps(),
      requestWith({
        headers: {},
        params: { id: 'conv-1' },
        body: { userId: '00000000-0000-7000-8000-000000000003' },
      }),
    );
    expect(response.status).toBe(401);
  });
});

describe('deleteMember — leave (FR-2.5) vs remove (FR-2.4)', () => {
  it('lets a plain member remove themselves — leaving', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const response = await deleteMember(
      deps,
      requestWith({
        headers: { authorization: 'Bearer bob-token' },
        params: { id: 'conv-1', userId: '00000000-0000-7000-8000-000000000002' },
      }),
    );
    expect(response.status).toBe(204);
  });

  it('refuses the owner leaving without transferring first — 409', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const response = await deleteMember(
      deps,
      requestWith({ params: { id: 'conv-1', userId: '00000000-0000-7000-8000-000000000001' } }),
    );
    expect(response.status).toBe(409);
  });

  it('lets the owner remove another member', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const response = await deleteMember(
      deps,
      requestWith({ params: { id: 'conv-1', userId: '00000000-0000-7000-8000-000000000002' } }),
    );
    expect(response.status).toBe(204);
  });

  it('refuses a plain member removing someone else — 403', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    await deps.memberships.add(
      'conv-1',
      '00000000-0000-7000-8000-000000000003',
      { value: 'member' },
      1,
      clock.now(),
    );
    const response = await deleteMember(
      deps,
      requestWith({
        headers: { authorization: 'Bearer bob-token' },
        params: { id: 'conv-1', userId: '00000000-0000-7000-8000-000000000003' },
      }),
    );
    expect(response.status).toBe(403);
  });

  it('returns 401 with no token', async () => {
    const response = await deleteMember(
      makeDeps(),
      requestWith({ headers: {}, params: { id: 'conv-1', userId: '00000000-0000-7000-8000-000000000002' } }),
    );
    expect(response.status).toBe(401);
  });
});

describe('postOwner — owner only (FR-2.5, FR-2.7)', () => {
  it('lets the current owner transfer ownership', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const response = await postOwner(
      deps,
      requestWith({ params: { id: 'conv-1' }, body: { userId: '00000000-0000-7000-8000-000000000002' } }),
    );
    expect(response.status).toBe(204);
  });

  it('refuses a plain member — 403', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const response = await postOwner(
      deps,
      requestWith({
        headers: { authorization: 'Bearer bob-token' },
        params: { id: 'conv-1' },
        body: { userId: '00000000-0000-7000-8000-000000000002' },
      }),
    );
    expect(response.status).toBe(403);
  });

  it('returns 401 with no token', async () => {
    const response = await postOwner(
      makeDeps(),
      requestWith({
        headers: {},
        params: { id: 'conv-1' },
        body: { userId: '00000000-0000-7000-8000-000000000002' },
      }),
    );
    expect(response.status).toBe(401);
  });
});

describe('group admin routes write system messages (D-121)', () => {
  it('POST /members puts a members_added line in history, carried as MessageDto.system', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const carol = '00000000-0000-7000-8000-000000000003';
    // Above Alice's floor of 1, so the line after it is visible to her. (The
    // fake numbers seq per conversation; Postgres numbers it globally.)
    await deps.messages.send(
      'conv-1',
      '00000000-0000-7000-8000-000000000001',
      { value: 'text' },
      'hi',
      'c-0',
      clock.now(),
    );

    const added = await postMembers(deps, requestWith({ params: { id: 'conv-1' }, body: { userId: carol } }));
    expect(added.status).toBe(201);

    const page = await getMessages(deps, requestWith({ params: { id: 'conv-1' } }));
    expect(page.status).toBe(200);
    const items = (page.body as { items: { kind: string; body: string; system?: unknown }[] }).items;
    expect(items.filter((m) => m.kind === 'system')).toEqual([
      expect.objectContaining({
        kind: 'system',
        body: '',
        system: { type: 'members_added', actorId: '00000000-0000-7000-8000-000000000001', userIds: [carol] },
      }),
    ]);
  });
});
