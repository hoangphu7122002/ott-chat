import { appError, ErrorCode, err, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import {
  deleteBannedTerm,
  getBannedTerms,
  putBannedTerm,
} from '@chat/adapters/inbound/http/handlers/admin-banned-terms.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import type { BannedTermListDto } from '@chat/contract/api/admin.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import {
  FakeBannedTermRepository,
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  withTransaction,
} from '@chat/tests/unit/fakes.js';
import { createBannedTerm } from '@chat/domain/banned-term.js';

const verifyAccessToken: VerifyAccessToken = async (token) =>
  token === 'admin-token'
    ? ok({ userId: 'admin-1', email: 'admin@example.com' })
    : err(appError(ErrorCode.Unauthorised, 'unknown token'));

const seed = createBannedTerm('địt mẹ mày');
if (!seed.ok) throw new Error(seed.error.message);

const makeDeps = (): { deps: ChatDeps; repo: FakeBannedTermRepository } => {
  const repo = new FakeBannedTermRepository([seed.value]);
  const deps = withTransaction({
    conversations: new FakeConversationRepository(),
    memberships: new FakeMembershipRepository(),
    messages: new FakeMessageRepository(),
    clock: fixedClock(new Date('2026-01-01T00:10:00.000Z')),
    verifyAccessToken,
    isAdmin: (userId: string) => Promise.resolve(ok(userId === 'admin-1')),
    bannedTerms: Object.assign(repo, { active: () => repo.list() }),
    builtInBannedTerms: ['idiot'],
  }) as ChatDeps;
  return { deps, repo };
};

const request = (id: string, body?: unknown): HttpRequest => ({
  headers: { authorization: 'Bearer admin-token' },
  params: { id },
  query: {},
  body,
});

describe('PUT|DELETE /admin/moderation/terms/:id on a built-in term (FR-7.4, D-187)', () => {
  it('lists the built-in term with the id the write routes must refuse', async () => {
    const { deps } = makeDeps();
    const response = await getBannedTerms(deps, request('x'));
    const body = response.body as BannedTermListDto;
    expect(body.items.find((item) => item.builtin)).toMatchObject({ id: 'builtin:idiot', term: 'idiot' });
  });

  it('PUT answers 409 "built-in terms are read-only", not "id is not valid"', async () => {
    const { deps, repo } = makeDeps();
    const response = await putBannedTerm(deps, request('builtin:idiot', { term: 'whatever' }));
    expect(response.status).toBe(409);
    expect(JSON.stringify(response.body)).toContain('built-in terms are read-only');
    expect(repo.rows).toHaveLength(1);
  });

  it('DELETE answers 409 "built-in terms are read-only", also when the colon is percent-encoded', async () => {
    const { deps } = makeDeps();
    for (const id of ['builtin:idiot', 'builtin%3Aidiot']) {
      const response = await deleteBannedTerm(deps, request(id));
      expect(response.status).toBe(409);
      expect(JSON.stringify(response.body)).toContain('built-in terms are read-only');
    }
  });

  it('a malformed id that is not a built-in one is still 400', async () => {
    const { deps } = makeDeps();
    expect((await deleteBannedTerm(deps, request('nope'))).status).toBe(400);
    expect((await putBannedTerm(deps, request('nope', { term: 'abc' }))).status).toBe(400);
  });
});
