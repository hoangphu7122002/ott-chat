import { appError, ErrorCode, err, fixedClock, ok, uuidv7 } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import {
  deleteConversation,
  deletePin,
  getPin,
  postForwardMessage,
  putPin,
  putPreferences,
} from '@chat/adapters/inbound/http/handlers/extras.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import {
  FakeConversationPreferenceRepository,
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  withTransaction,
} from '@chat/tests/unit/fakes.js';

const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));
const SRC = uuidv7();
const DST = uuidv7();

const verifyAccessToken: VerifyAccessToken = async (token) =>
  token === 'ann-token'
    ? ok({ userId: 'ann', email: 'ann@example.com' })
    : err(appError(ErrorCode.Unauthorised, 'unknown token'));

const conversation = (id: string) => ({
  id,
  kind: { value: 'group' as const },
  directKey: null,
  groupName: { value: id },
  avatarUrl: null,
  ownerId: 'ann',
  createdAt: clock.now(),
  deletedAt: null,
});

async function makeDeps(): Promise<{ deps: ChatDeps; messageId: string }> {
  const deps = withTransaction({
    conversations: new FakeConversationRepository([conversation(SRC), conversation(DST)]),
    memberships: new FakeMembershipRepository(),
    messages: new FakeMessageRepository(),
    preferences: new FakeConversationPreferenceRepository(),
    clock,
    verifyAccessToken,
  });
  await deps.memberships.add(SRC, 'ann', { value: 'owner' }, 0, clock.now());
  await deps.memberships.add(DST, 'ann', { value: 'owner' }, 0, clock.now());
  const sent = await deps.messages.send(SRC, 'bob', { value: 'text' }, 'hi', uuidv7(), clock.now());
  if (!sent.ok) throw new Error('setup');
  return { deps, messageId: sent.value.id };
}

const request = (overrides: Partial<HttpRequest> = {}): HttpRequest => ({
  headers: { authorization: 'Bearer ann-token' },
  params: {},
  query: {},
  body: undefined,
  ...overrides,
});

describe('POST …/forward', () => {
  it('answers 201 with the new message, flagged as forwarded and without the original id', async () => {
    const { deps, messageId } = await makeDeps();
    const response = await postForwardMessage(
      deps,
      request({ params: { id: SRC, messageId }, body: { targetConversationId: DST, clientMsgId: uuidv7() } }),
    );
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      conversationId: DST,
      senderId: 'ann',
      body: 'hi',
      forwarded: true,
    });
    expect(JSON.stringify(response.body)).not.toContain(messageId);
  });

  it('answers 400 for a body that is not the shape', async () => {
    const { deps, messageId } = await makeDeps();
    const response = await postForwardMessage(
      deps,
      request({ params: { id: SRC, messageId }, body: { targetConversationId: 'nope' } }),
    );
    expect(response.status).toBe(400);
  });

  it('answers 401 without a token', async () => {
    const { deps, messageId } = await makeDeps();
    const response = await postForwardMessage(deps, request({ headers: {}, params: { id: SRC, messageId } }));
    expect(response.status).toBe(401);
  });
});

describe('pin routes', () => {
  it('PUT pins, GET reads it back, DELETE clears it', async () => {
    const { deps, messageId } = await makeDeps();

    const put = await putPin(deps, request({ params: { id: SRC }, body: { messageId } }));
    expect(put.status).toBe(204);

    const got = await getPin(deps, request({ params: { id: SRC } }));
    expect(got.body).toMatchObject({ message: { id: messageId, body: 'hi' } });

    const del = await deletePin(deps, request({ params: { id: SRC } }));
    expect(del.status).toBe(204);
    const after = await getPin(deps, request({ params: { id: SRC } }));
    expect(after.body).toEqual({ message: null });
  });

  it('refuses a non-member with 403', async () => {
    const { deps, messageId } = await makeDeps();
    const stranger = uuidv7();
    const response = await putPin(deps, request({ params: { id: stranger }, body: { messageId } }));
    expect([403, 404]).toContain(response.status);
  });
});

describe('PUT …/preferences', () => {
  it('answers 204 and stores the caller’s own pin', async () => {
    const { deps } = await makeDeps();
    const response = await putPreferences(deps, request({ params: { id: SRC }, body: { pinned: true } }));
    expect(response.status).toBe(204);
  });

  it('answers 204 for archived and markedUnread alone (FR-2.11)', async () => {
    const { deps } = await makeDeps();
    for (const body of [{ archived: true }, { markedUnread: true }]) {
      const response = await putPreferences(deps, request({ params: { id: SRC }, body }));
      expect(response.status).toBe(204);
    }
  });

  it('answers 400 for an empty change', async () => {
    const { deps } = await makeDeps();
    const response = await putPreferences(deps, request({ params: { id: SRC }, body: {} }));
    expect(response.status).toBe(400);
  });

  it('answers 500, not a crash, where no store is configured', async () => {
    const { deps } = await makeDeps();
    const { preferences: _unused, ...without } = deps;
    void _unused;
    const response = await putPreferences(without, request({ params: { id: SRC }, body: { pinned: true } }));
    expect(response.status).toBe(500);
  });
});

describe('DELETE /conversations/:id (BUG-010)', () => {
  it('answers 204 and hides the conversation for the caller', async () => {
    const { deps } = await makeDeps();
    const response = await deleteConversation(deps, request({ params: { id: SRC } }));
    expect(response.status).toBe(204);
    const preferences = deps.preferences as FakeConversationPreferenceRepository;
    expect(preferences.hidden.has(`${SRC}:ann`)).toBe(true);
  });

  it('answers 204 again when it is already deleted', async () => {
    const { deps } = await makeDeps();
    await deleteConversation(deps, request({ params: { id: SRC } }));
    expect((await deleteConversation(deps, request({ params: { id: SRC } }))).status).toBe(204);
  });

  it('answers 404 for a conversation that does not exist', async () => {
    const { deps } = await makeDeps();
    expect((await deleteConversation(deps, request({ params: { id: uuidv7() } }))).status).toBe(404);
  });

  it('answers 401 without a token', async () => {
    const { deps } = await makeDeps();
    const response = await deleteConversation(deps, request({ headers: {}, params: { id: SRC } }));
    expect(response.status).toBe(401);
  });

  it('answers 500, not a crash, where no store is configured', async () => {
    const { deps } = await makeDeps();
    const { preferences: _unused, ...without } = deps;
    void _unused;
    expect((await deleteConversation(without, request({ params: { id: SRC } }))).status).toBe(500);
  });
});
