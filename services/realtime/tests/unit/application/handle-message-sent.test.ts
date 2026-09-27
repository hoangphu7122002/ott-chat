import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import { describe, expect, it } from 'vitest';
import { handleMessageSent } from '@realtime/application/handle-message-sent.js';
import { HANDLER_NAME } from '@realtime/application/ports.js';
import {
  FakeConnectionPoster,
  FakeConnectionRepository,
  FakeEventStore,
  FakeMembershipRepository,
  FakeMessageRepository,
} from '@realtime/tests/unit/fakes.js';

const NOW = new Date('2026-01-01T00:00:00Z');

const baseEvent: MessageSentEvent = {
  type: 'MessageSent',
  eventId: 'e1',
  occurredAt: NOW.toISOString(),
  messageId: 'm1',
  conversationId: 'c1',
  senderId: 'sender',
  kind: 'text',
  preview: 'hi there',
};

const storedMessage = {
  id: 'm1',
  conversationId: 'c1',
  senderId: 'sender',
  // T13 — the frame carries the same `senderDisplayName` the HTTP route does.
  // `expect(posted[0]?.frame).toEqual({ type: 'message', message: storedMessage })`
  // below is what holds the two shapes together: a repository that stopped
  // resolving the name would push a frame that no longer equals this.
  senderDisplayName: 'Nguyễn Hoàng Phú',
  kind: 'text' as const,
  body: 'hi there, this is the full body the preview truncated',
  clientMsgId: 'client-1',
  seq: 3,
  createdAt: NOW.toISOString(),
};

function makeDeps() {
  const memberships = new FakeMembershipRepository({ c1: ['sender', 'r1'] });
  const connections = new FakeConnectionRepository([
    { userId: 'sender', connectionId: 'conn-sender', connectedAt: NOW },
    { userId: 'r1', connectionId: 'conn-r1', connectedAt: NOW },
  ]);
  return {
    events: new FakeEventStore(),
    messages: new FakeMessageRepository([storedMessage]),
    memberships,
    connections,
    poster: new FakeConnectionPoster(),
  };
}

describe('handleMessageSent', () => {
  it('reads the full message row (never the truncated event preview) and announces it to every member, sender included', async () => {
    const deps = makeDeps();

    const result = await handleMessageSent(deps, baseEvent);

    expect(result.ok).toBe(true);
    const posted = deps.poster.posted;
    expect(posted.map((p) => p.connectionId).sort()).toEqual(['conn-r1', 'conn-sender']);
    expect(posted[0]?.frame).toEqual({ type: 'message', message: storedMessage });
  });

  it('skips a duplicate delivery of the same event', async () => {
    const deps = makeDeps();

    await handleMessageSent(deps, baseEvent);
    const second = await handleMessageSent(deps, baseEvent);

    expect(second.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(2); // not 4 — the second delivery was a no-op
  });

  it("claims under this consumer's own handler name", async () => {
    const deps = makeDeps();

    await handleMessageSent(deps, baseEvent);

    const duplicate = await deps.events.claim(baseEvent.eventId, HANDLER_NAME);
    expect(duplicate).toEqual({ ok: true, value: 'duplicate' });
  });

  it('a message no longer found (retracted before this consumer ran) is a no-op, not an error', async () => {
    const deps = makeDeps();
    deps.messages = new FakeMessageRepository([]);

    const result = await handleMessageSent(deps, baseEvent);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(0);
  });

  it("propagates a failure to read the message — this consumer's own Result never masks it", async () => {
    const deps = makeDeps();
    deps.messages.fail();

    const result = await handleMessageSent(deps, baseEvent);

    expect(result.ok).toBe(false);
    expect(deps.poster.posted).toHaveLength(0);
  });
});
