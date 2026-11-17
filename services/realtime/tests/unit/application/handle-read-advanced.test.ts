import { describe, expect, it } from 'vitest';
import type { ReadAdvancedEvent } from '@chat/contract/events/read-advanced.js';
import { handleReadAdvanced } from '@realtime/application/handle-read-advanced.js';
import {
  FakeConnectionPoster,
  FakeConnectionRepository,
  FakeEventStore,
} from '@realtime/tests/unit/fakes.js';

const NOW = new Date('2026-01-01T00:00:00Z');

const event: ReadAdvancedEvent = {
  type: 'ReadAdvanced',
  eventId: 'event-1',
  occurredAt: NOW.toISOString(),
  conversationId: 'conv-1',
  readerId: 'reader',
  lastReadSeq: 7,
  memberIds: ['sender', 'reader'],
};

function makeDeps() {
  return {
    events: new FakeEventStore(),
    connections: new FakeConnectionRepository([
      { userId: 'sender', connectionId: 'conn-sender', connectedAt: NOW },
      { userId: 'reader', connectionId: 'conn-reader-phone', connectedAt: NOW },
      { userId: 'reader', connectionId: 'conn-reader-laptop', connectedAt: NOW },
      { userId: 'outsider', connectionId: 'conn-out', connectedAt: NOW },
    ]),
    poster: new FakeConnectionPoster(),
  };
}

describe('handleReadAdvanced (FR-3.7)', () => {
  it('posts one ReadFrame to every connection of every member — the reader’s other devices included — and no one else', async () => {
    const deps = makeDeps();

    const result = await handleReadAdvanced(deps, event);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted.map((p) => p.connectionId).sort()).toEqual([
      'conn-reader-laptop',
      'conn-reader-phone',
      'conn-sender',
    ]);
    for (const { frame } of deps.poster.posted) {
      expect(frame).toEqual({ type: 'read', conversationId: 'conv-1', userId: 'reader', lastReadSeq: 7 });
    }
  });

  it('skips a duplicate delivery of the same event (D-56)', async () => {
    const deps = makeDeps();

    await handleReadAdvanced(deps, event);
    const second = await handleReadAdvanced(deps, event);

    expect(second.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(3); // not 6
  });

  it('a draft without memberIds is acknowledged and ignored, not failed', async () => {
    const deps = makeDeps();
    const thin: ReadAdvancedEvent = {
      type: 'ReadAdvanced',
      eventId: 'event-thin',
      occurredAt: NOW.toISOString(),
      conversationId: 'conv-1',
      readerId: 'reader',
      lastReadSeq: 7,
    };

    const result = await handleReadAdvanced(deps, thin);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(0);
  });
});
