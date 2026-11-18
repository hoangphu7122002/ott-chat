import type { MessageEditedEvent } from '@chat/contract/events/message-edited.js';
import { describe, expect, it } from 'vitest';
import { handleMessageEdited } from '@realtime/application/handle-message-edited.js';
import {
  FakeConnectionPoster,
  FakeConnectionRepository,
  FakeEventStore,
} from '@realtime/tests/unit/fakes.js';

const NOW = new Date('2026-11-18T10:00:00Z');

const editedMessage = {
  id: 'm1',
  conversationId: 'c1',
  senderId: 'sender',
  senderDisplayName: 'An',
  kind: 'text' as const,
  body: 'meet at 8, @Bình',
  clientMsgId: 'client-1',
  seq: 3,
  createdAt: NOW.toISOString(),
  editedAt: '2026-11-18T10:02:00.000Z',
  mentions: [{ userId: 'r1', start: 11, length: 5 }],
};

const event: MessageEditedEvent = {
  type: 'MessageEdited',
  eventId: 'e1',
  occurredAt: '2026-11-18T10:02:00.000Z',
  messageId: 'm1',
  conversationId: 'c1',
  senderId: 'sender',
  message: editedMessage,
  memberIds: ['sender', 'r1'],
};

function makeDeps() {
  const connections = new FakeConnectionRepository([
    { userId: 'sender', connectionId: 'conn-sender', connectedAt: NOW },
    { userId: 'r1', connectionId: 'conn-r1', connectedAt: NOW },
    { userId: 'outsider', connectionId: 'conn-out', connectedAt: NOW },
  ]);
  return { events: new FakeEventStore(), connections, poster: new FakeConnectionPoster() };
}

describe('handleMessageEdited (FR-5.12)', () => {
  it('pushes the edited message as an ordinary message frame to every member and nobody else', async () => {
    const deps = makeDeps();

    const result = await handleMessageEdited(deps, event);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted.map((p) => p.connectionId).sort()).toEqual(['conn-r1', 'conn-sender']);
    // The same frame a send produces: the client replaces the message it holds under this id.
    expect(deps.poster.posted[0]?.frame).toEqual({ type: 'message', message: editedMessage });
  });

  it('announces a redelivered event once', async () => {
    const deps = makeDeps();

    await handleMessageEdited(deps, event);
    const second = await handleMessageEdited(deps, event);

    expect(second.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(2);
  });

  it('announces a second edit of the same message, which is a different event', async () => {
    const deps = makeDeps();

    await handleMessageEdited(deps, event);
    await handleMessageEdited(deps, { ...event, eventId: 'e2' });

    expect(deps.poster.posted).toHaveLength(4);
  });

  it('acknowledges and ignores a thin event with no message or members', async () => {
    const deps = makeDeps();
    const { message, memberIds, ...thin } = event;
    void message;
    void memberIds;

    const result = await handleMessageEdited(deps, thin);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(0);
  });
});
