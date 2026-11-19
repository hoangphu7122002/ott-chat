import { describe, expect, it } from 'vitest';
import { processRecord } from '@realtime/adapters/inbound/sqs/handlers.js';
import {
  FakeConnectionPoster,
  FakeConnectionRepository,
  FakeEventStore,
} from '@realtime/tests/unit/fakes.js';

const NOW = new Date('2026-09-25T10:00:00.000Z');

const storedMessage = {
  id: 'm1',
  conversationId: 'c1',
  senderId: 'sender',
  senderDisplayName: 'Nguyễn Hoàng Phú',
  kind: 'text' as const,
  body: 'hi',
  clientMsgId: 'client-1',
  seq: 1,
  createdAt: NOW.toISOString(),
};

function makeDeps() {
  return {
    events: new FakeEventStore(),
    connections: new FakeConnectionRepository([
      { userId: 'sender', connectionId: 'conn-sender', connectedAt: NOW },
      { userId: 'r1', connectionId: 'conn-r1', connectedAt: NOW },
    ]),
    poster: new FakeConnectionPoster(),
  };
}

const messageSentBody = JSON.stringify({
  type: 'MessageSent',
  eventId: 'e1',
  occurredAt: NOW.toISOString(),
  messageId: 'm1',
  conversationId: 'c1',
  senderId: 'sender',
  kind: 'text',
  preview: 'hi',
  message: storedMessage,
  memberIds: ['sender', 'r1'],
});

const reactionAddedBody = JSON.stringify({
  type: 'ReactionAdded',
  eventId: 'e2',
  occurredAt: NOW.toISOString(),
  messageId: 'm1',
  conversationId: 'c1',
  reactorId: 'r1',
  recipientId: 'sender',
  reaction: 'heart',
  reactions: [{ userId: 'r1', code: 'heart' }],
  memberIds: ['sender', 'r1'],
});

const readAdvancedBody = JSON.stringify({
  type: 'ReadAdvanced',
  eventId: 'e3',
  occurredAt: NOW.toISOString(),
  conversationId: 'c1',
  readerId: 'r1',
  lastReadSeq: 4,
  memberIds: ['sender', 'r1'],
});

const messageEditedBody = JSON.stringify({
  type: 'MessageEdited',
  eventId: 'e4',
  occurredAt: NOW.toISOString(),
  messageId: 'm1',
  conversationId: 'c1',
  senderId: 'sender',
  message: { ...storedMessage, body: 'hi, edited', editedAt: NOW.toISOString() },
  memberIds: ['sender', 'r1'],
});

const messageRetractedBody = JSON.stringify({
  type: 'MessageRetracted',
  eventId: 'e5',
  occurredAt: NOW.toISOString(),
  messageId: 'm1',
  conversationId: 'c1',
  seq: 1,
  retractedBy: 'sender',
  message: { ...storedMessage, body: '', retractedAt: NOW.toISOString() },
  memberIds: ['sender', 'r1'],
});

describe('processRecord', () => {
  it('BUG-009 — routes a MessageRetracted body to fan-out as a message frame with retractedAt', async () => {
    const deps = makeDeps();

    const result = await processRecord(deps, messageRetractedBody);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(2);
    expect(deps.poster.posted[0]?.frame).toMatchObject({
      type: 'message',
      message: { id: 'm1', body: '', retractedAt: NOW.toISOString() },
    });
  });

  it('BUG-009 — a redelivered MessageRetracted body announces once', async () => {
    const deps = makeDeps();

    await processRecord(deps, messageRetractedBody);
    const second = await processRecord(deps, messageRetractedBody);

    expect(second.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(2);
  });

  it('FR-5.12 — routes a MessageEdited body to fan-out as a message frame with the new text', async () => {
    const deps = makeDeps();

    const result = await processRecord(deps, messageEditedBody);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(2);
    expect(deps.poster.posted[0]?.frame).toMatchObject({
      type: 'message',
      message: { id: 'm1', body: 'hi, edited', editedAt: NOW.toISOString() },
    });
  });

  it('routes a MessageSent body to fan-out', async () => {
    const deps = makeDeps();

    const result = await processRecord(deps, messageSentBody);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(2);
  });

  it('routes a ReactionAdded body to the reaction fan-out (release #7 — it used to be a no-op)', async () => {
    const deps = makeDeps();

    const result = await processRecord(deps, reactionAddedBody);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(2);
    const frame = deps.poster.posted[0]?.frame;
    expect(frame?.type).toBe('reaction');
  });

  it('routes a ReadAdvanced body to the read fan-out as a ReadFrame (FR-3.7)', async () => {
    const deps = makeDeps();

    const result = await processRecord(deps, readAdvancedBody);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(2);
    expect(deps.poster.posted[0]?.frame).toEqual({
      type: 'read',
      conversationId: 'c1',
      userId: 'r1',
      lastReadSeq: 4,
    });
  });

  it('routes a DeliveredAdvanced body to the delivery fan-out as a DeliveredFrame, to the others only (D-165)', async () => {
    const deps = makeDeps();

    const result = await processRecord(
      deps,
      JSON.stringify({
        type: 'DeliveredAdvanced',
        eventId: 'e-del',
        occurredAt: NOW.toISOString(),
        conversationId: 'c1',
        userId: 'r1',
        lastDeliveredSeq: 4,
        memberIds: ['sender', 'r1'],
      }),
    );

    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(1);
    expect(deps.poster.posted[0]?.frame).toEqual({
      type: 'delivered',
      conversationId: 'c1',
      userId: 'r1',
      lastDeliveredSeq: 4,
    });
  });

  it('acknowledges a thin MessageSent / ReactionAdded (pre-D-129) without posting and without failing', async () => {
    const deps = makeDeps();
    const thin = (body: string) => {
      const rest = JSON.parse(body) as Record<string, unknown>;
      delete rest['message'];
      delete rest['memberIds'];
      delete rest['reactions'];
      return JSON.stringify(rest);
    };

    expect((await processRecord(deps, thin(messageSentBody))).ok).toBe(true);
    expect((await processRecord(deps, thin(reactionAddedBody))).ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(0);
  });

  it('fails on a malformed body without touching any port', async () => {
    const deps = makeDeps();

    const result = await processRecord(deps, '{not json');

    expect(result.ok).toBe(false);
    expect(deps.poster.posted).toHaveLength(0);
  });

  it('succeeds without side effects on an event type it does not handle', async () => {
    const deps = makeDeps();

    const result = await processRecord(
      deps,
      JSON.stringify({ type: 'Other', eventId: 'e9', occurredAt: 'x' }),
    );

    expect(result.ok).toBe(true);
  });
});
