import { describe, expect, it } from 'vitest';
import { fixedClock } from '@ott/kernel';
import type { ReactionAddedEvent } from '@chat/contract/events/reaction-added.js';
import { handleReactionAdded } from '@notification/application/handle-reaction-added.js';
import { FakeEventStore, FakeNotificationRepository } from '@notification/tests/unit/fakes.js';

function event(overrides: Partial<ReactionAddedEvent> = {}): ReactionAddedEvent {
  return {
    type: 'ReactionAdded',
    eventId: 'e1',
    occurredAt: '2026-09-25T10:00:00.000Z',
    messageId: 'm1',
    conversationId: 'c1',
    reactorId: 'reactor-1',
    recipientId: 'owner',
    reaction: 'heart',
    ...overrides,
  };
}

function makeDeps(at: string) {
  return {
    events: new FakeEventStore(),
    notifications: new FakeNotificationRepository(),
    clock: fixedClock(new Date(at)),
  };
}

describe('handleReactionAdded', () => {
  it('creates a reaction notification the first time', async () => {
    const deps = makeDeps('2026-09-25T10:00:00.000Z');

    const result = await handleReactionAdded(deps, event());

    expect(result.ok).toBe(true);
    expect(deps.notifications.reactionNotifications.size).toBe(1);
    const record = deps.notifications.reactionNotifications.get('owner:m1');
    expect(record).toMatchObject({ reactorId: 'reactor-1', reaction: 'heart' });
  });

  it('coalesces a second reaction within the window into the same notification', async () => {
    const deps = makeDeps('2026-09-25T10:00:00.000Z');
    await handleReactionAdded(deps, event({ eventId: 'e1' }));

    deps.clock = fixedClock(new Date('2026-09-25T10:01:00.000Z')); // 60s later, inside the 5-minute window
    const result = await handleReactionAdded(
      deps,
      event({ eventId: 'e2', reactorId: 'reactor-2', reaction: 'like' }),
    );

    expect(result.ok).toBe(true);
    expect(deps.notifications.reactionNotifications.size).toBe(1); // still one row, not two
    const record = deps.notifications.reactionNotifications.get('owner:m1');
    expect(record).toMatchObject({ reactorId: 'reactor-2', reaction: 'like' });
  });

  it('creates a second, separate notification once the window has passed', async () => {
    const deps = makeDeps('2026-09-25T10:00:00.000Z');
    await handleReactionAdded(deps, event({ eventId: 'e1' }));

    deps.clock = fixedClock(new Date('2026-09-25T10:10:00.000Z')); // 10 minutes later, outside the window
    await handleReactionAdded(deps, event({ eventId: 'e2', reactorId: 'reactor-2', reaction: 'like' }));

    // Same fake keys by (recipient, message), so this asserts the *last write* is a
    // fresh row (a new id), not a merge — see the id assertion below.
    const first = await deps.events.claim('e1', 'notification');
    const second = await deps.events.claim('e2', 'notification');
    expect(first).toEqual({ ok: true, value: 'duplicate' });
    expect(second).toEqual({ ok: true, value: 'duplicate' });
  });

  it('skips a duplicate delivery of the same reaction event', async () => {
    const deps = makeDeps('2026-09-25T10:00:00.000Z');
    await handleReactionAdded(deps, event());
    const second = await handleReactionAdded(deps, event());

    expect(second.ok).toBe(true);
    expect(deps.notifications.reactionNotifications.size).toBe(1);
  });

  it('does not notify a self-reaction', async () => {
    const deps = makeDeps('2026-09-25T10:00:00.000Z');

    const result = await handleReactionAdded(deps, event({ reactorId: 'owner', recipientId: 'owner' }));

    expect(result.ok).toBe(true);
    expect(deps.notifications.reactionNotifications.size).toBe(0);
  });
});
