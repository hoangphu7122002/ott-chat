import { appError, ErrorCode, err, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { deleteReaction, putReaction } from '@chat/adapters/inbound/http/handlers/reactions.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  FakeReactionRepository,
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
    reactions: new FakeReactionRepository(),
    clock,
    verifyAccessToken,
    ...overrides,
  });
}

/**
 * `reactions` genuinely **absent**, not set to `undefined` — `exactOptionalPropertyTypes`
 * (this service's `tsconfig.json`) treats those as different types, and an
 * environment without a `ReactionRepository` configured never has the key at
 * all (`entrypoints/http/lambda.ts` only spreads it in when wired).
 */
function makeDepsWithoutReactions(): ChatDeps {
  return withTransaction({
    conversations: new FakeConversationRepository(),
    memberships: new FakeMembershipRepository(),
    messages: new FakeMessageRepository(),
    clock,
    verifyAccessToken,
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

/** Seeds a group with Alice (`user-1`) as owner and sender, Bob (`user-2`) as a plain member. */
async function seedGroupWithMessage(deps: ChatDeps): Promise<{ messageId: string }> {
  await deps.conversations.createGroup('conv-1', { value: 'Lớp CO5185' }, 'user-1', clock.now());
  await deps.memberships.add('conv-1', 'user-1', { value: 'owner' }, 1, clock.now());
  await deps.memberships.add('conv-1', 'user-2', { value: 'member' }, 1, clock.now());
  const sent = await deps.messages.send('conv-1', 'user-1', { value: 'text' }, 'hi', 'client-1', clock.now());
  if (!sent.ok) throw new Error('setup failed');
  return { messageId: sent.value.id };
}

describe('putReaction', () => {
  it('lets a member react, and answers 204', async () => {
    const deps = makeDeps();
    const { messageId } = await seedGroupWithMessage(deps);

    const response = await putReaction(
      deps,
      requestWith({
        headers: { authorization: 'Bearer bob-token' },
        params: { id: 'conv-1', messageId },
        body: { code: 'heart' },
      }),
    );
    expect(response.status).toBe(204);

    const summary = await (deps.reactions as FakeReactionRepository).summarise([messageId], 'user-2');
    expect(summary.ok && summary.value.get(messageId)).toEqual([{ code: 'heart', count: 1, mine: true }]);
  });

  it('returns 400 for a malformed body', async () => {
    const deps = makeDeps();
    const { messageId } = await seedGroupWithMessage(deps);
    const response = await putReaction(deps, requestWith({ params: { id: 'conv-1', messageId }, body: {} }));
    expect(response.status).toBe(400);
  });

  /**
   * T9. The body field is `code` — the same word `ReactionSummaryDto.code`
   * uses on the way back. `reaction` was the old server-only spelling that no
   * client ever sent; this asserts there is now exactly one name, so a body in
   * the old shape is a malformed body like any other.
   *
   * Note what this test cannot prove on its own: that the *client* sends
   * `code`. That is the whole shape of F-16, and it is why the proof for this
   * defect is `tests/e2e/reactions.spec.ts`, which carries one value from a
   * click to a stored row. This pair of unit tests only pins the server end.
   */
  it('returns 400 for the old `reaction` field — one name for the field, and it is `code`', async () => {
    const deps = makeDeps();
    const { messageId } = await seedGroupWithMessage(deps);
    const response = await putReaction(
      deps,
      requestWith({ params: { id: 'conv-1', messageId }, body: { reaction: 'heart' } }),
    );
    expect(response.status).toBe(400);
  });

  it('returns 400 for a reaction code that is not on the list', async () => {
    const deps = makeDeps();
    const { messageId } = await seedGroupWithMessage(deps);
    const response = await putReaction(
      deps,
      requestWith({ params: { id: 'conv-1', messageId }, body: { code: 'sparkles' } }),
    );
    expect(response.status).toBe(400);
  });

  it('returns 401 with no token', async () => {
    const deps = makeDeps();
    const { messageId } = await seedGroupWithMessage(deps);
    const response = await putReaction(
      deps,
      requestWith({ headers: {}, params: { id: 'conv-1', messageId }, body: { code: 'heart' } }),
    );
    expect(response.status).toBe(401);
  });

  it('refuses a non-member — 403', async () => {
    const deps = makeDeps();
    const { messageId } = await seedGroupWithMessage(deps);
    const response = await putReaction(
      deps,
      requestWith({
        headers: { authorization: 'Bearer bob-token' },
        params: { id: 'no-such-conversation', messageId },
        body: { code: 'heart' },
      }),
    );
    expect(response.status).toBe(403);
  });

  it('answers 500 when no reactions store is configured — never crashes', async () => {
    const deps = makeDepsWithoutReactions();
    const response = await putReaction(
      deps,
      requestWith({ params: { id: 'conv-1', messageId: 'message-1' }, body: { code: 'heart' } }),
    );
    expect(response.status).toBe(500);
  });
});

describe('deleteReaction', () => {
  it('removes the caller’s own reaction — idempotent, 204 both times', async () => {
    const deps = makeDeps();
    const { messageId } = await seedGroupWithMessage(deps);
    await putReaction(
      deps,
      requestWith({
        headers: { authorization: 'Bearer bob-token' },
        params: { id: 'conv-1', messageId },
        body: { code: 'heart' },
      }),
    );

    const first = await deleteReaction(
      deps,
      requestWith({ headers: { authorization: 'Bearer bob-token' }, params: { id: 'conv-1', messageId } }),
    );
    const second = await deleteReaction(
      deps,
      requestWith({ headers: { authorization: 'Bearer bob-token' }, params: { id: 'conv-1', messageId } }),
    );
    expect(first.status).toBe(204);
    expect(second.status).toBe(204);

    const summary = await (deps.reactions as FakeReactionRepository).summarise([messageId], 'user-2');
    expect(summary.ok && summary.value.get(messageId)).toBeUndefined();
  });

  it('returns 401 with no token', async () => {
    const deps = makeDeps();
    const { messageId } = await seedGroupWithMessage(deps);
    const response = await deleteReaction(
      deps,
      requestWith({ headers: {}, params: { id: 'conv-1', messageId } }),
    );
    expect(response.status).toBe(401);
  });

  it('answers 500 when no reactions store is configured', async () => {
    const deps = makeDepsWithoutReactions();
    const response = await deleteReaction(
      deps,
      requestWith({ params: { id: 'conv-1', messageId: 'message-1' } }),
    );
    expect(response.status).toBe(500);
  });
});
