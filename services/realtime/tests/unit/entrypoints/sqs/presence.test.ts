import { fixedClock } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { isPresenceRecord, parseEventBody } from '@realtime/adapters/inbound/sqs/translate.js';
import { createOnlineConnectionsSource } from '@realtime/application/online-connections-source.js';
import type { Sleeper } from '@realtime/application/ports.js';
import { createHandler } from '@realtime/entrypoints/sqs/main.js';
import {
  FakeConnectionPoster,
  FakeConnectionRepository,
  FakeEventStore,
  FakePresenceConnections,
} from '@realtime/tests/unit/fakes.js';

const NOW = new Date('2026-01-01T00:10:00.000Z');
const clock = fixedClock(NOW);
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);

const presenceBody = (online: boolean) =>
  JSON.stringify({
    type: 'PresenceChanged',
    eventId: 'p1',
    occurredAt: NOW.toISOString(),
    userId: 'an',
    online,
    audienceIds: ['binh'],
  });

const messageBody = JSON.stringify({
  type: 'MessageSent',
  eventId: 'm-event',
  occurredAt: NOW.toISOString(),
  messageId: 'm1',
  conversationId: 'c1',
  senderId: 'sender',
  kind: 'text',
  preview: 'hi',
  message: { id: 'm1', conversationId: 'c1' },
  memberIds: ['binh'],
});

describe('PresenceChanged parsing', () => {
  it('parses a well-formed event, audience included', () => {
    const result = parseEventBody(presenceBody(true));

    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({
        type: 'PresenceChanged',
        userId: 'an',
        online: true,
        audienceIds: ['binh'],
      }),
    });
  });

  it('parses an event with no audience (an unenriched draft) so it can be acknowledged', () => {
    const result = parseEventBody(
      JSON.stringify({
        type: 'PresenceChanged',
        eventId: 'p',
        occurredAt: NOW.toISOString(),
        userId: 'an',
        online: false,
      }),
    );

    expect(result.ok).toBe(true);
  });

  it('fails on a malformed one (online is not a boolean)', () => {
    const result = parseEventBody(
      JSON.stringify({ type: 'PresenceChanged', eventId: 'p', occurredAt: 'x', userId: 'an', online: 'yes' }),
    );

    expect(result.ok).toBe(false);
  });

  it('isPresenceRecord reads the type without validating the rest, and never throws', () => {
    expect(isPresenceRecord(presenceBody(false))).toBe(true);
    expect(isPresenceRecord(messageBody)).toBe(false);
    expect(isPresenceRecord('not json')).toBe(false);
    expect(isPresenceRecord('null')).toBe(false);
  });
});

describe('createHandler with a PresenceChanged in the batch (FR-3.10, D-181)', () => {
  it('does not hold a chat message behind an "offline" that is waiting out its debounce', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const sleeper: Sleeper = { sleep: () => gate };
    const presence = new FakePresenceConnections().seed('binh', 'c-binh', ago(5_000));
    const poster = new FakeConnectionPoster();
    const handler = createHandler({
      events: new FakeEventStore(),
      connections: new FakeConnectionRepository([
        { userId: 'binh', connectionId: 'c-binh', connectedAt: NOW },
      ]),
      poster,
      presence: {
        connections: presence,
        online: createOnlineConnectionsSource({ connections: presence, clock }),
        clock,
        sleeper,
      },
    });

    const running = handler({
      Records: [
        { messageId: 'presence', body: presenceBody(false) }, // first in the batch, waiting
        { messageId: 'message', body: messageBody },
      ],
    });
    // Let the message record run to its post while the presence record is still waiting.
    for (let i = 0; i < 50; i += 1) await Promise.resolve();
    expect(poster.posted.map((p) => p.frame.type)).toEqual(['message']);

    release();
    const response = await running;

    expect(response).toEqual({ batchItemFailures: [] });
    expect(poster.posted.map((p) => p.frame.type).sort()).toEqual(['message', 'presence']);
  });

  it('without presence wiring a PresenceChanged is acknowledged and does nothing', async () => {
    const poster = new FakeConnectionPoster();
    const handler = createHandler({
      events: new FakeEventStore(),
      connections: new FakeConnectionRepository(),
      poster,
    });

    const response = await handler({ Records: [{ messageId: 'presence', body: presenceBody(true) }] });

    expect(response).toEqual({ batchItemFailures: [] });
    expect(poster.posted).toEqual([]);
  });

  it('reports a malformed presence record as a failure of that record alone', async () => {
    const handler = createHandler({
      events: new FakeEventStore(),
      connections: new FakeConnectionRepository(),
      poster: new FakeConnectionPoster(),
    });

    const response = await handler({
      Records: [
        {
          messageId: 'bad',
          body: JSON.stringify({
            type: 'PresenceChanged',
            eventId: 'p',
            occurredAt: 'x',
            userId: 'an',
            online: 1,
          }),
        },
        { messageId: 'good', body: presenceBody(true) },
      ],
    });

    expect(response).toEqual({ batchItemFailures: [{ itemIdentifier: 'bad' }] });
  });
});
