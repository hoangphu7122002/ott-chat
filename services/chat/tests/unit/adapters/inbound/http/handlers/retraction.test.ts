import { describe, expect, it } from 'vitest';
import { ok, type AppError, type Result } from '@ott/kernel';
import { SERVICE_TOKEN_HEADER, type HttpRequest, type VerifiedCaller } from '@ott/platform/http';
import { patchMessage } from '@chat/adapters/inbound/http/handlers/retraction.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Message } from '@chat/domain/message.js';
import {
  FakeConversationRepository,
  FakeMessageRepository,
  RecordingEventPublisher,
  withTransaction,
} from '@chat/tests/unit/fakes.js';

const NOW = new Date('2026-09-26T00:00:00.000Z');
const CONVERSATION = '01900000-0000-7000-8000-000000000001';
const SENDER = '00000000-0000-4000-8000-00000000000a';

const conversation: Conversation = {
  id: CONVERSATION,
  kind: { value: 'direct' },
  directKey: 'a:b',
  groupName: null,
  avatarUrl: null,
  ownerId: null,
  createdAt: new Date('2026-09-01T00:00:00.000Z'),
  deletedAt: null,
};

const message: Message = {
  id: 'msg-1',
  conversationId: CONVERSATION,
  senderId: SENDER,
  kind: { value: 'text' },
  body: 'something regrettable',
  clientMsgId: 'client-1',
  seq: 7,
  createdAt: new Date('2026-09-25T00:00:00.000Z'),
  deletedAt: null,
  retractedAt: null,
  retractedBy: null,
  retractedReason: null,
};

/**
 * `withServiceToken: false` **omits the key** rather than setting it to
 * `undefined` — `exactOptionalPropertyTypes` is on, and the two are different
 * types here for the same reason they are different at runtime: an
 * environment that was never given the secret.
 */
const deps = ({ withServiceToken = true } = {}): ChatDeps =>
  withTransaction({
    conversations: new FakeConversationRepository([conversation]),
    memberships: undefined as never, // this route never reads memberships
    messages: new FakeMessageRepository([message]),
    clock: { now: () => NOW },
    verifyAccessToken: async (token: string): Promise<Result<VerifiedCaller, AppError>> =>
      ok({ userId: token === 'sender' ? SENDER : 'someone-else', email: 'a@example.com' }),
    ...(withServiceToken
      ? { serviceToken: { headerName: SERVICE_TOKEN_HEADER, token: 'the-real-token' } }
      : {}),
  }) as unknown as ChatDeps;

const request = (over: Partial<HttpRequest> = {}): HttpRequest => ({
  headers: {},
  params: { id: CONVERSATION, messageId: 'msg-1' },
  query: {},
  body: {},
  ...over,
});

describe('PATCH /conversations/:id/messages/:messageId', () => {
  it('lets the sender retract their own message, and returns it with the body gone', async () => {
    const response = await patchMessage(deps(), request({ headers: { authorization: 'Bearer sender' } }));

    expect(response.status).toBe(200);
    const body = response.body as { body: string; retractedAt?: string };
    // The whole point of dropping it in the DTO mapper: a retracted body has
    // no reason to leave the server, so no client can render it by forgetting
    // to check a flag.
    expect(body.body).toBe('');
    expect(body.retractedAt).toBe(NOW.toISOString());
  });

  it('lets a service retract a message it did not send, with a reason', async () => {
    const response = await patchMessage(
      deps(),
      request({
        headers: { [SERVICE_TOKEN_HEADER]: 'the-real-token' },
        body: { reason: 'contains a banned term: "idiot"' },
      }),
    );

    expect(response.status).toBe(200);
    expect((response.body as { retractedReason?: string }).retractedReason).toBe(
      'contains a banned term: "idiot"',
    );
  });

  it('rejects a wrong service token instead of falling through to bearer auth', async () => {
    // The failure this route is most likely to have: treating an invalid token
    // as an absent one would answer 401 "missing bearer token" to a caller that
    // never claimed to have one, and send whoever is debugging it to the wrong
    // system entirely.
    const response = await patchMessage(
      deps(),
      request({ headers: { [SERVICE_TOKEN_HEADER]: 'guessed', authorization: 'Bearer sender' } }),
    );

    expect(response.status).toBe(403);
  });

  it('refuses a reason from a user rather than silently dropping it', async () => {
    const response = await patchMessage(
      deps(),
      request({ headers: { authorization: 'Bearer sender' }, body: { reason: 'because' } }),
    );

    expect(response.status).toBe(400);
  });

  it('requires a reason from a service', async () => {
    const response = await patchMessage(
      deps(),
      request({ headers: { [SERVICE_TOKEN_HEADER]: 'the-real-token' }, body: {} }),
    );

    expect(response.status).toBe(400);
  });

  it('rejects a service caller in an environment that has no service token configured', async () => {
    // Absent configuration means "nobody may be a service", never "skip the
    // check" — otherwise `make dev` would accept any caller claiming to be one.
    const response = await patchMessage(
      deps({ withServiceToken: false }),
      request({ headers: { [SERVICE_TOKEN_HEADER]: 'anything' }, body: { reason: 'x' } }),
    );

    expect(response.status).toBe(403);
  });

  it('BUG-009: publishes MessageRetracted for a retraction, so the other members see it live', async () => {
    const events = new RecordingEventPublisher();

    const response = await patchMessage(
      { ...deps(), events },
      request({ headers: { authorization: 'Bearer sender' } }),
    );

    expect(response.status).toBe(200);
    expect(events.published).toHaveLength(1);
    expect(events.published[0]).toMatchObject({ type: 'MessageRetracted', messageId: 'msg-1', seq: 7 });
  });

  it('BUG-009: a service (moderation) retraction is published the same way', async () => {
    const events = new RecordingEventPublisher();

    await patchMessage(
      { ...deps(), events },
      request({ headers: { [SERVICE_TOKEN_HEADER]: 'the-real-token' }, body: { reason: 'banned' } }),
    );

    expect(events.published[0]).toMatchObject({ type: 'MessageRetracted', reason: 'banned' });
  });

  it('answers 401 when a user presents no credentials at all', async () => {
    const response = await patchMessage(deps(), request());
    expect(response.status).toBe(401);
  });

  it('will not let one user retract another’s message', async () => {
    const response = await patchMessage(
      deps(),
      request({ headers: { authorization: 'Bearer someone-else' } }),
    );

    expect(response.status).toBe(403);
  });
});
