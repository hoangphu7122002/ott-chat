import { describe, expect, it } from 'vitest';
import type { ReactionAddedEvent } from '@chat/contract/events/reaction-added.js';
import { handleReactionChanged } from '@realtime/application/handle-reaction-changed.js';
import {
  FakeConnectionPoster,
  FakeConnectionRepository,
  FakeEventStore,
  FakeMembershipRepository,
  FakeReactionRepository,
} from '@realtime/tests/unit/fakes.js';

const NOW = new Date('2026-01-01T00:00:00Z');

const baseEvent: ReactionAddedEvent = {
  type: 'ReactionAdded',
  eventId: 'event-1',
  occurredAt: NOW.toISOString(),
  messageId: 'msg-1',
  conversationId: 'conv-1',
  reactorId: 'user-1',
  recipientId: 'user-2',
  reaction: 'heart',
};

function makeDeps() {
  const memberships = new FakeMembershipRepository();
  memberships.add('conv-1', 'user-1');
  memberships.add('conv-1', 'user-2');
  const connections = new FakeConnectionRepository([
    { userId: 'user-1', connectionId: 'conn-1', connectedAt: NOW },
    { userId: 'user-2', connectionId: 'conn-2', connectedAt: NOW },
  ]);
  return {
    events: new FakeEventStore(),
    reactions: new FakeReactionRepository({ 'msg-1': [{ userId: 'user-1', code: 'heart' }] }),
    memberships,
    connections,
    poster: new FakeConnectionPoster(),
  };
}

describe('handleReactionChanged', () => {
  it('announces the reaction to every member of the conversation', async () => {
    const deps = makeDeps();

    const result = await handleReactionChanged(deps, baseEvent);

    expect(result.ok).toBe(true);
    expect(deps.poster.posted.map((p) => p.connectionId).sort()).toEqual(['conn-1', 'conn-2']);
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

  it('an empty conversation (no members) still succeeds, posting nothing', async () => {
    const deps = { ...makeDeps(), memberships: new FakeMembershipRepository() };
    const result = await handleReactionChanged(deps, baseEvent);
    expect(result.ok).toBe(true);
    expect(deps.poster.posted).toHaveLength(0);
  });
});
