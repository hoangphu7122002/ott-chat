import { describe, expect, it } from 'vitest';
import { createHandler } from '@realtime/entrypoints/sqs/main.js';
import {
  FakeConnectionPoster,
  FakeConnectionRepository,
  FakeEventStore,
  FakeMembershipRepository,
  FakeMessageRepository,
  FakeReactionRepository,
} from '@realtime/tests/unit/fakes.js';

const NOW = new Date('2026-09-25T10:00:00.000Z');

const storedMessage = (id: string) => ({
  id,
  conversationId: 'c1',
  senderId: 'sender',
  senderDisplayName: 'Nguyễn Hoàng Phú',
  kind: 'text' as const,
  body: 'hi',
  clientMsgId: `client-${id}`,
  seq: 1,
  createdAt: NOW.toISOString(),
});

function makeDeps() {
  return {
    events: new FakeEventStore(),
    messages: new FakeMessageRepository([storedMessage('m1'), storedMessage('m2')]),
    reactions: new FakeReactionRepository(),
    memberships: new FakeMembershipRepository({ c1: ['sender', 'r1'] }),
    connections: new FakeConnectionRepository([
      { userId: 'sender', connectionId: 'conn-sender', connectedAt: NOW },
      { userId: 'r1', connectionId: 'conn-r1', connectedAt: NOW },
    ]),
    poster: new FakeConnectionPoster(),
  };
}

const goodBody = (messageId: string, eventId: string) =>
  JSON.stringify({
    type: 'MessageSent',
    eventId,
    occurredAt: NOW.toISOString(),
    messageId,
    conversationId: 'c1',
    senderId: 'sender',
    kind: 'text',
    preview: 'hi',
  });

describe('createHandler (SQS entrypoint)', () => {
  it('returns no batchItemFailures when every record succeeds', async () => {
    const handler = createHandler(makeDeps());

    const response = await handler({ Records: [{ messageId: 'msg-1', body: goodBody('m1', 'e1') }] });

    expect(response).toEqual({ batchItemFailures: [] });
  });

  it("reports only the bad record's messageId — the rest of the batch still succeeds", async () => {
    const deps = makeDeps();
    const handler = createHandler(deps);

    const response = await handler({
      Records: [
        { messageId: 'good-1', body: goodBody('m1', 'e1') },
        { messageId: 'bad-1', body: '{not json' },
        { messageId: 'good-2', body: goodBody('m2', 'e2') },
      ],
    });

    expect(response).toEqual({ batchItemFailures: [{ itemIdentifier: 'bad-1' }] });
    // both good records actually posted, not just "did not error"
    expect(deps.poster.posted).toHaveLength(4); // 2 members x 2 messages
  });

  it('treats an unexpected throw the same as a Result failure — isolated, not fatal to the batch', async () => {
    const deps = makeDeps();
    deps.memberships.listMembers = () => {
      throw new Error('boom');
    };
    const handler = createHandler(deps);

    const response = await handler({
      Records: [
        { messageId: 'throws', body: goodBody('m1', 'e1') },
        {
          // A type this consumer does not act on at all — not `ReactionAdded`,
          // which release #7 now validates and would fail on a body this
          // sparse (see `translate.test.ts`).
          messageId: 'fine',
          body: JSON.stringify({ type: 'SomeFutureEvent', eventId: 'e9', occurredAt: 'x' }),
        },
      ],
    });

    expect(response).toEqual({ batchItemFailures: [{ itemIdentifier: 'throws' }] });
  });
});
