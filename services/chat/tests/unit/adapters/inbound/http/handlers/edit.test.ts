import { appError, ErrorCode, err, fixedClock, ok, uuidv7 } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { patchMessageBody } from '@chat/adapters/inbound/http/handlers/edit.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  RecordingEventPublisher,
  withTransaction,
} from '@chat/tests/unit/fakes.js';

const SENT = new Date('2026-11-18T10:00:00.000Z');
const clock = fixedClock(new Date(SENT.getTime() + 60_000));
const GROUP = uuidv7();

const verifyAccessToken: VerifyAccessToken = async (token) =>
  token === 'ann-token'
    ? ok({ userId: 'ann', email: 'ann@example.com' })
    : token === 'bob-token'
      ? ok({ userId: 'bob', email: 'bob@example.com' })
      : err(appError(ErrorCode.Unauthorised, 'unknown token'));

async function makeDeps(): Promise<{ deps: ChatDeps; events: RecordingEventPublisher; messageId: string }> {
  const events = new RecordingEventPublisher();
  const deps = withTransaction({
    conversations: new FakeConversationRepository([
      {
        id: GROUP,
        kind: { value: 'group' as const },
        directKey: null,
        groupName: { value: 'g' },
        avatarUrl: null,
        ownerId: 'ann',
        createdAt: SENT,
        deletedAt: null,
      },
    ]),
    memberships: new FakeMembershipRepository(),
    messages: new FakeMessageRepository(),
    events,
    clock,
    verifyAccessToken,
  });
  await deps.memberships.add(GROUP, 'ann', { value: 'owner' }, 0, SENT);
  await deps.memberships.add(GROUP, 'bob', { value: 'member' }, 0, SENT);
  const sent = await deps.messages.send(GROUP, 'ann', { value: 'text' }, 'draft', uuidv7(), SENT);
  if (!sent.ok) throw new Error('setup');
  return { deps, events, messageId: sent.value.id };
}

const request = (overrides: Partial<HttpRequest> = {}): HttpRequest => ({
  headers: { authorization: 'Bearer ann-token' },
  params: {},
  query: {},
  body: undefined,
  ...overrides,
});

describe('PATCH …/messages/:messageId/body (FR-5.12)', () => {
  it('answers 200 with the edited message and publishes MessageEdited', async () => {
    const { deps, events, messageId } = await makeDeps();
    const response = await patchMessageBody(
      deps,
      request({ params: { id: GROUP, messageId }, body: { body: 'final' } }),
    );

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: messageId, body: 'final', editedAt: expect.any(String) });
    expect(events.published.map((event) => event.type)).toEqual(['MessageEdited']);
  });

  it('answers 403 to someone who is not the sender', async () => {
    const { deps, messageId } = await makeDeps();
    const response = await patchMessageBody(
      deps,
      request({
        headers: { authorization: 'Bearer bob-token' },
        params: { id: GROUP, messageId },
        body: { body: 'hijack' },
      }),
    );
    expect(response.status).toBe(403);
  });

  it('answers 403 once the configured window has passed', async () => {
    const { deps, messageId } = await makeDeps();
    const response = await patchMessageBody(
      { ...deps, editWindowMs: 30_000 },
      request({ params: { id: GROUP, messageId }, body: { body: 'too late' } }),
    );
    expect(response.status).toBe(403);
  });

  it('answers 400 for a body that is not the expected shape', async () => {
    const { deps, messageId } = await makeDeps();
    const response = await patchMessageBody(
      deps,
      request({ params: { id: GROUP, messageId }, body: { body: 7 } }),
    );
    expect(response.status).toBe(400);
  });

  it('answers 401 without a token', async () => {
    const { deps, messageId } = await makeDeps();
    const response = await patchMessageBody(
      deps,
      request({ headers: {}, params: { id: GROUP, messageId }, body: { body: 'x' } }),
    );
    expect(response.status).toBe(401);
  });
});
