import { describe, expect, it } from 'vitest';
import type { DeliveredAdvancedEvent } from '@chat/contract/events/delivered-advanced.js';
import { handleDeliveredAdvanced } from '@realtime/application/handle-delivered-advanced.js';
import {
  FakeConnectionPoster,
  FakeConnectionRepository,
  FakeEventStore,
} from '@realtime/tests/unit/fakes.js';

const NOW = new Date('2026-01-01T00:00:00Z');

const event: DeliveredAdvancedEvent = {
  type: 'DeliveredAdvanced',
  eventId: 'event-1',
  occurredAt: NOW.toISOString(),
  conversationId: 'conv-1',
  userId: 'recipient',
  lastDeliveredSeq: 7,
  memberIds: ['sender', 'recipient', 'third'],
};

function makeDeps() {
  return {
    events: new FakeEventStore(),
    connections: new FakeConnectionRepository([
      { userId: 'sender', connectionId: 'conn-sender', connectedAt: NOW },
      { userId: 'recipient', connectionId: 'conn-recipient', connectedAt: NOW },
      { userId: 'third', connectionId: 'conn-third', connectedAt: NOW },
      { userId: 'outsider', connectionId: 'conn-out', connectedAt: NOW },
    ]),
    poster: new FakeConnectionPoster(),
  };
}

describe('handleDeliveredAdvanced (FR-3.7, D-165)', () => {
  it('posts one DeliveredFrame to every OTHER member’s connections — not the acknowledger, not outsiders', async () => {
    const deps = makeDeps();

    const result = await handleDeliveredAdvanced(deps, event);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted.map((p) => p.connectionId).sort()).toEqual(['conn-sender', 'conn-third']);
    for (const { frame } of deps.poster.posted) {
      expect(frame).toEqual({
        type: 'delivered',
        conversationId: 'conv-1',
        userId: 'recipient',
        lastDeliveredSeq: 7,
      });
    }
  });

  it('skips a duplicate delivery of the same event (D-56)', async () => {
    const deps = makeDeps();

    await handleDeliveredAdvanced(deps, event);
    const second = await handleDeliveredAdvanced(deps, event);

    expect(second.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(2); // not 4
  });

  it('a draft without memberIds is acknowledged and ignored, not failed', async () => {
    const deps = makeDeps();
    const thin: DeliveredAdvancedEvent = {
      type: 'DeliveredAdvanced',
      eventId: 'event-thin',
      occurredAt: NOW.toISOString(),
      conversationId: 'conv-1',
      userId: 'recipient',
      lastDeliveredSeq: 7,
    };

    const result = await handleDeliveredAdvanced(deps, thin);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(0);
  });
});
