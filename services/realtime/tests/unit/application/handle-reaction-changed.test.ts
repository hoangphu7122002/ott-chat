import { describe, expect, it } from 'vitest';
import type { ReactionAddedEvent } from '@chat/contract/events/reaction-added.js';
import type { ReactionRemovedEvent } from '@chat/contract/events/reaction-removed.js';
import { handleReactionChanged } from '@realtime/application/handle-reaction-changed.js';
import {
  FakeConnectionPoster,
  FakeConnectionRepository,
  FakeEventStore,
} from '@realtime/tests/unit/fakes.js';

const NOW = new Date('2026-01-01T00:00:00Z');

const thinEvent: ReactionAddedEvent = {
  type: 'ReactionAdded',
  eventId: 'event-1',
  occurredAt: NOW.toISOString(),
  messageId: 'msg-1',
  conversationId: 'conv-1',
  reactorId: 'user-1',
  recipientId: 'user-2',
  reaction: 'heart',
};

const baseEvent: ReactionAddedEvent = {
  ...thinEvent,
  memberIds: ['user-1', 'user-2'],
  reactions: [{ userId: 'user-1', code: 'heart' }],
};

function makeDeps() {
  return {
    events: new FakeEventStore(),
    connections: new FakeConnectionRepository([
      { userId: 'user-1', connectionId: 'conn-1', connectedAt: NOW },
      { userId: 'user-2', connectionId: 'conn-2', connectedAt: NOW },
      { userId: 'outsider', connectionId: 'conn-out', connectedAt: NOW },
    ]),
    poster: new FakeConnectionPoster(),
  };
}

describe('handleReactionChanged', () => {
  it('announces the event-carried reactions to every event-carried member, and only them (D-129)', async () => {
    const deps = makeDeps();

    const result = await handleReactionChanged(deps, baseEvent);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted.map((p) => p.connectionId).sort()).toEqual(['conn-1', 'conn-2']);
    const frame = deps.poster.posted.find((p) => p.connectionId === 'conn-1')?.frame;
    expect(frame).toEqual({
      type: 'reaction',
      conversationId: 'conv-1',
      messageId: 'msg-1',
      reactions: [{ code: 'heart', count: 1, mine: true }],
    });
  });

  it('handles ReactionRemoved the same way — an empty list is announced', async () => {
    const deps = makeDeps();
    const removed: ReactionRemovedEvent = {
      type: 'ReactionRemoved',
      eventId: 'event-2',
      occurredAt: NOW.toISOString(),
      messageId: 'msg-1',
      conversationId: 'conv-1',
      reactorId: 'user-1',
      recipientId: 'user-2',
      memberIds: ['user-1'],
      reactions: [],
    };

    const result = await handleReactionChanged(deps, removed);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(1);
    expect(deps.poster.posted[0]?.frame).toMatchObject({ type: 'reaction', reactions: [] });
  });

  it('skips a duplicate delivery of the same event', async () => {
    const deps = makeDeps();

    await handleReactionChanged(deps, baseEvent);
    const second = await handleReactionChanged(deps, baseEvent);

    expect(second.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(2); // not 4 — the second delivery was a no-op
  });

  it("claims under this consumer's own handler name", async () => {
    const deps = makeDeps();
    await handleReactionChanged(deps, baseEvent);
    expect(deps.events.size).toBe(1);
  });

  it('an empty member list still succeeds, posting nothing', async () => {
    const deps = makeDeps();
    const result = await handleReactionChanged(deps, { ...baseEvent, memberIds: [] });
    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(0);
  });

  it('a thin event from before the cut-over (no reactions/memberIds) is acknowledged and ignored, not failed', async () => {
    const deps = makeDeps();

    const result = await handleReactionChanged(deps, thinEvent);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(0);
  });

  it('an event with reactions but no memberIds is ignored too', async () => {
    const deps = makeDeps();
    const result = await handleReactionChanged(deps, { ...thinEvent, reactions: [] });
    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(0);
  });
});
