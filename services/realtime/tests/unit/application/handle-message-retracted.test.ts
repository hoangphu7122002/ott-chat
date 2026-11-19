import type { MessageRetractedEvent } from '@chat/contract/events/message-retracted.js';
import { describe, expect, it } from 'vitest';
import { handleMessageRetracted } from '@realtime/application/handle-message-retracted.js';
import {
  FakeConnectionPoster,
  FakeConnectionRepository,
  FakeEventStore,
} from '@realtime/tests/unit/fakes.js';

const NOW = new Date('2026-11-18T10:00:00Z');

const retractedMessage = {
  id: 'm1',
  conversationId: 'c1',
  senderId: 'sender',
  senderDisplayName: 'An',
  kind: 'text' as const,
  body: '',
  clientMsgId: 'client-1',
  seq: 3,
  createdAt: NOW.toISOString(),
  retractedAt: '2026-11-18T10:02:00.000Z',
};

const event: MessageRetractedEvent = {
  type: 'MessageRetracted',
  eventId: 'e1',
  occurredAt: '2026-11-18T10:02:00.000Z',
  messageId: 'm1',
  conversationId: 'c1',
  seq: 3,
  retractedBy: 'sender',
  message: retractedMessage,
  memberIds: ['sender', 'r1'],
};

function makeDeps() {
  const connections = new FakeConnectionRepository([
    { userId: 'sender', connectionId: 'conn-sender', connectedAt: NOW },
    { userId: 'sender', connectionId: 'conn-sender-2', connectedAt: NOW },
    { userId: 'r1', connectionId: 'conn-r1', connectedAt: NOW },
    { userId: 'outsider', connectionId: 'conn-out', connectedAt: NOW },
  ]);
  return { events: new FakeEventStore(), connections, poster: new FakeConnectionPoster() };
}

describe('handleMessageRetracted (BUG-009)', () => {
  it('pushes the retracted message as an ordinary message frame (the senders other devices included) to every member and nobody else', async () => {
    const deps = makeDeps();

    const result = await handleMessageRetracted(deps, event);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted.map((p) => p.connectionId).sort()).toEqual([
      'conn-r1',
      'conn-sender',
      'conn-sender-2',
    ]);
    // The same frame a send produces: the client replaces the message it holds under this id; retractedAt rides on the DTO.
    expect(deps.poster.posted[0]?.frame).toEqual({ type: 'message', message: retractedMessage });
  });

  it('announces a redelivered event once', async () => {
    const deps = makeDeps();

    await handleMessageRetracted(deps, event);
    const second = await handleMessageRetracted(deps, event);

    expect(second.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(3);
  });

  it('announces a second event for the same message, which is a different event', async () => {
    const deps = makeDeps();

    await handleMessageRetracted(deps, event);
    await handleMessageRetracted(deps, { ...event, eventId: 'e2' });

    expect(deps.poster.posted).toHaveLength(6);
  });

  it('acknowledges and ignores a thin event with no message or members', async () => {
    const deps = makeDeps();
    const { message, memberIds, ...thin } = event;
    void message;
    void memberIds;

    const result = await handleMessageRetracted(deps, thin);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(0);
  });
});
