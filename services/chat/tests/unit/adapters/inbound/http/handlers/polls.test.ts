import { appError, ErrorCode, err, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { postLinkPreview } from '@chat/adapters/inbound/http/handlers/link-preview.js';
import { postPollClose, putPollVotes } from '@chat/adapters/inbound/http/handlers/polls.js';
import { getMessages, postMessages } from '@chat/adapters/inbound/http/handlers.js';
import { chatApp } from '@chat/adapters/inbound/http/routes.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import type { LinkPageFetcher, LinkPreviewCache } from '@chat/application/ports.js';
import type { LinkPreviewResponse } from '@chat/contract/api/link-preview.js';
import type { MessageDto, MessagePageDto } from '@chat/contract/api/message.js';
import type { PollDto } from '@chat/contract/api/poll.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  FakePollRepository,
  withTransaction,
} from '@chat/tests/unit/fakes.js';

const clock = fixedClock(new Date('2026-06-01T10:00:00.000Z'));
const CLIENT_ID = '00000000-0000-7000-8000-0000000000aa';

const verifyAccessToken: VerifyAccessToken = async (token) => {
  if (token === 'alice-token') return ok({ userId: 'user-1', email: 'alice@example.com' });
  if (token === 'bob-token') return ok({ userId: 'user-2', email: 'bob@example.com' });
  if (token === 'carol-token') return ok({ userId: 'user-3', email: 'carol@example.com' });
  return err(appError(ErrorCode.Unauthorised, 'unknown token'));
};

const makeDeps = (over: Partial<ChatDeps> = {}): ChatDeps => {
  const messages = new FakeMessageRepository();
  return withTransaction({
    conversations: new FakeConversationRepository(),
    memberships: new FakeMembershipRepository(),
    messages,
    polls: new FakePollRepository(messages),
    clock,
    verifyAccessToken,
    ...over,
  });
};

const request = (over: Partial<HttpRequest> = {}): HttpRequest => ({
  headers: { authorization: 'Bearer alice-token' },
  params: {},
  query: {},
  body: undefined,
  ...over,
});

const seedGroup = async (deps: ChatDeps): Promise<void> => {
  await deps.conversations.createGroup('conv-1', { value: 'Lop' }, 'user-1', clock.now());
  await deps.memberships.add('conv-1', 'user-1', { value: 'owner' }, 0, clock.now());
  await deps.memberships.add('conv-1', 'user-2', { value: 'member' }, 0, clock.now());
};

const sendPoll = async (deps: ChatDeps, body: Record<string, unknown> = {}) => {
  const response = await postMessages(
    deps,
    request({
      params: { id: 'conv-1' },
      body: {
        kind: 'poll',
        body: 'Lunch?',
        clientMsgId: CLIENT_ID,
        poll: { options: ['Pho', 'Bun'], multiple: false, anonymous: false },
        ...body,
      },
    }),
  );
  return { response, dto: response.body as MessageDto };
};

describe('POST /conversations/:id/messages — a poll (FR-5.17)', () => {
  it('answers 201 with kind poll and the options, no votes yet', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const { response, dto } = await sendPoll(deps);
    expect(response.status).toBe(201);
    expect(dto.kind).toBe('poll');
    expect(dto.body).toBe('Lunch?');
    expect(dto.poll).toEqual({
      multiple: false,
      anonymous: false,
      options: [
        { id: 'o1', text: 'Pho', count: 0, mine: false, voterIds: [] },
        { id: 'o2', text: 'Bun', count: 0, mine: false, voterIds: [] },
      ],
      voterCount: 0,
    });
  });

  it('400 for a malformed poll block, and for a poll the domain refuses', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    expect((await sendPoll(deps, { poll: { options: 'nope' } })).response.status).toBe(400);
    expect((await sendPoll(deps, { poll: { options: ['only one'] } })).response.status).toBe(400);
    expect((await sendPoll(deps, { poll: undefined })).response.status).toBe(400);
  });
});

describe('PUT …/poll/votes', () => {
  it('records the vote, answers 200 with the poll as the voter sees it, and history then carries the tally', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const { dto } = await sendPoll(deps);

    const voted = await putPollVotes(
      deps,
      request({
        headers: { authorization: 'Bearer bob-token' },
        params: { id: 'conv-1', messageId: dto.id },
        body: { optionIds: ['o2'] },
      }),
    );
    expect(voted.status).toBe(200);
    const poll = voted.body as PollDto;
    expect(poll.options.map((o) => [o.count, o.mine])).toEqual([
      [0, false],
      [1, true],
    ]);

    const asBob = await getMessages(
      deps,
      request({ headers: { authorization: 'Bearer bob-token' }, params: { id: 'conv-1' }, query: {} }),
    );
    const bobSees = (asBob.body as MessagePageDto).items[0]?.poll;
    expect(bobSees?.options[1]).toMatchObject({ count: 1, mine: true });
    const asAlice = await getMessages(deps, request({ params: { id: 'conv-1' }, query: {} }));
    expect((asAlice.body as MessagePageDto).items[0]?.poll?.options[1]).toMatchObject({
      count: 1,
      mine: false,
    });
  });

  it('400 for a body without optionIds, 400 for two options on a single-choice poll', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const { dto } = await sendPoll(deps);
    const params = { id: 'conv-1', messageId: dto.id };
    expect((await putPollVotes(deps, request({ params, body: {} }))).status).toBe(400);
    expect((await putPollVotes(deps, request({ params, body: { optionIds: ['o1', 'o2'] } }))).status).toBe(
      400,
    );
  });

  it('401 without a token, 403 for a non-member, 404 for an unknown message', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const { dto } = await sendPoll(deps);
    const params = { id: 'conv-1', messageId: dto.id };
    expect((await putPollVotes(deps, request({ headers: {}, params, body: { optionIds: [] } }))).status).toBe(
      401,
    );
    expect(
      (
        await putPollVotes(
          deps,
          request({ headers: { authorization: 'Bearer carol-token' }, params, body: { optionIds: [] } }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await putPollVotes(
          deps,
          request({ headers: { authorization: 'Bearer nobody' }, params, body: { optionIds: [] } }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await putPollVotes(
          deps,
          request({ params: { id: 'conv-1', messageId: 'missing' }, body: { optionIds: [] } }),
        )
      ).status,
    ).toBe(404);
  });

  it('409 once the poll is closed', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const { dto } = await sendPoll(deps);
    const params = { id: 'conv-1', messageId: dto.id };
    expect((await postPollClose(deps, request({ params }))).status).toBe(200);
    const late = await putPollVotes(
      deps,
      request({ headers: { authorization: 'Bearer bob-token' }, params, body: { optionIds: ['o1'] } }),
    );
    expect(late.status).toBe(409);
  });

  it('answers 500 "not configured" where no PollRepository is wired, and serves nothing else differently', async () => {
    const deps = makeDeps();
    const { polls: _polls, ...without } = deps;
    void _polls;
    const response = await putPollVotes(
      without,
      request({ params: { id: 'a', messageId: 'b' }, body: { optionIds: [] } }),
    );
    expect(response.status).toBe(500);
  });
});

describe('POST …/poll/close', () => {
  it('lets the creator close it, answers 200 with closedAt, and 403 for another member', async () => {
    const deps = makeDeps();
    await seedGroup(deps);
    const { dto } = await sendPoll(deps);
    const params = { id: 'conv-1', messageId: dto.id };

    const other = await postPollClose(
      deps,
      request({ headers: { authorization: 'Bearer bob-token' }, params }),
    );
    expect(other.status).toBe(403);

    const closed = await postPollClose(deps, request({ params }));
    expect(closed.status).toBe(200);
    expect((closed.body as PollDto).closedAt).toBe(clock.now().toISOString());
  });
});

describe('routes', () => {
  it('declares the poll and link-preview routes, unambiguously', () => {
    const paths = chatApp.routes.map((route) => `${route.method} ${route.path}`);
    expect(paths).toContain('put /conversations/:id/messages/:messageId/poll/votes');
    expect(paths).toContain('post /conversations/:id/messages/:messageId/poll/close');
    expect(paths).toContain('post /link-preview');
  });
});

describe('POST /link-preview (FR-5.16)', () => {
  class Cache implements LinkPreviewCache {
    async find() {
      return ok(null);
    }
    async save() {
      return ok(undefined);
    }
  }
  const fetcher = (html: string | null): LinkPageFetcher => ({
    async fetchHtml(url) {
      return ok(html === null ? null : { html, finalUrl: url });
    },
  });
  const withPreview = (html: string | null): ChatDeps =>
    makeDeps({ linkFetcher: fetcher(html), linkCache: new Cache() });

  it('answers 200 with the card, and { preview: null } when there is none', async () => {
    const card = await postLinkPreview(
      withPreview('<title>Hi</title>'),
      request({ body: { url: 'https://example.com/x' } }),
    );
    expect(card.status).toBe(200);
    expect((card.body as LinkPreviewResponse).preview).toMatchObject({ title: 'Hi', host: 'example.com' });

    const none = await postLinkPreview(
      withPreview(null),
      request({ body: { url: 'https://example.com/x' } }),
    );
    expect(none.status).toBe(200);
    expect(none.body).toEqual({ preview: null });
  });

  it('400 for a URL that is not http(s), or a missing one', async () => {
    const deps = withPreview('<title>Hi</title>');
    expect((await postLinkPreview(deps, request({ body: { url: 'file:///etc/passwd' } }))).status).toBe(400);
    expect((await postLinkPreview(deps, request({ body: { url: 'javascript:alert(1)' } }))).status).toBe(400);
    expect((await postLinkPreview(deps, request({ body: {} }))).status).toBe(400);
    expect((await postLinkPreview(deps, request({ body: { url: 'x'.repeat(3000) } }))).status).toBe(400);
  });

  it('401 without a token; 500 where no fetcher is wired', async () => {
    expect(
      (
        await postLinkPreview(
          withPreview(null),
          request({ headers: {}, body: { url: 'https://a.example/' } }),
        )
      ).status,
    ).toBe(401);
    expect((await postLinkPreview(makeDeps(), request({ body: { url: 'https://a.example/' } }))).status).toBe(
      500,
    );
  });
});
