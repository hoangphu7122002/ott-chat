import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import { describe, expect, it } from 'vitest';
import { handleMessageSent } from '@realtime/application/handle-message-sent.js';
import { HANDLER_NAME } from '@realtime/application/ports.js';
import {
  FakeConnectionPoster,
  FakeConnectionRepository,
  FakeEventStore,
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

const event: MessageSentEvent = { ...baseEvent, message: storedMessage, memberIds: ['sender', 'r1'] };

function makeDeps() {
  const connections = new FakeConnectionRepository([
    { userId: 'sender', connectionId: 'conn-sender', connectedAt: NOW },
    { userId: 'r1', connectionId: 'conn-r1', connectedAt: NOW },
    { userId: 'outsider', connectionId: 'conn-out', connectedAt: NOW },
  ]);
  return { events: new FakeEventStore(), connections, poster: new FakeConnectionPoster() };
}

describe('handleMessageSent', () => {
  it('announces the event-carried message (never the truncated preview) to every event-carried member, sender included, and only them (D-129)', async () => {
    const deps = makeDeps();

    const result = await handleMessageSent(deps, event);

    expect(result.ok).toBe(true);
    const posted = deps.poster.posted;
    expect(posted.map((p) => p.connectionId).sort()).toEqual(['conn-r1', 'conn-sender']);
    expect(posted[0]?.frame).toEqual({ type: 'message', message: storedMessage });
  });

  it('skips a duplicate delivery of the same event', async () => {
    const deps = makeDeps();

    await handleMessageSent(deps, event);
    const second = await handleMessageSent(deps, event);

    expect(second.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(2); // not 4 — the second delivery was a no-op
  });

  it("claims under this consumer's own handler name", async () => {
    const deps = makeDeps();

    await handleMessageSent(deps, event);

    const duplicate = await deps.events.claim(event.eventId, HANDLER_NAME);
    expect(duplicate).toEqual({ ok: true, value: 'duplicate' });
  });

  it('an event without a message (deleted before publish) is acknowledged, posting nothing', async () => {
    const deps = makeDeps();
    const withoutMessage: MessageSentEvent = { ...baseEvent, memberIds: ['sender', 'r1'] };

    const result = await handleMessageSent(deps, withoutMessage);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(0);
  });

  it('a thin event from before the cut-over (no message, no memberIds) is acknowledged and ignored, not failed', async () => {
    const deps = makeDeps();

    const result = await handleMessageSent(deps, baseEvent);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(0);
  });

  it('an event with a message but no memberIds is ignored too', async () => {
    const deps = makeDeps();

    const result = await handleMessageSent(deps, { ...baseEvent, message: storedMessage });

    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(0);
  });

  it("propagates a failure to look up connections — this consumer's own Result never masks it", async () => {
    const deps = makeDeps();
    deps.connections.fail();

    const result = await handleMessageSent(deps, event);

    expect(result.ok).toBe(false);
  });
});
