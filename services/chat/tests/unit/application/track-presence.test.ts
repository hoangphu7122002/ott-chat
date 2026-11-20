import { fixedClock } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { trackConnectionClosed, trackConnectionOpened } from '@chat/application/track-presence.js';
import type { PresenceChangedEvent } from '@chat/contract/events/presence-changed.js';
import { FakeConnectionRepository, RecordingEventPublisher } from '@chat/tests/unit/fakes.js';

const NOW = new Date('2026-01-01T00:10:00.000Z');
const clock = fixedClock(NOW);
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);

const published = (events: RecordingEventPublisher): PresenceChangedEvent[] =>
  events.published.filter((e): e is PresenceChangedEvent => e.type === 'PresenceChanged');

// FR-3.10, D-181 — first connection opens, last connection closes; nothing in between.
describe('trackConnectionOpened', () => {
  it('announces online for the first connection of a person', async () => {
    const connections = new FakeConnectionRepository();
    const events = new RecordingEventPublisher();
    await connections.register('an', 'c1', NOW);

    await trackConnectionOpened({ connections, events, clock }, { userId: 'an', connectionId: 'c1' });

    expect(published(events)).toEqual([
      expect.objectContaining({
        type: 'PresenceChanged',
        userId: 'an',
        online: true,
        occurredAt: NOW.toISOString(),
      }),
    ]);
  });

  it('announces nothing for a second device: a multi-device person does not flap', async () => {
    const connections = new FakeConnectionRepository();
    const events = new RecordingEventPublisher();
    connections.seedConnection('an', 'phone', ago(20_000));
    await connections.register('an', 'laptop', NOW);

    await trackConnectionOpened({ connections, events, clock }, { userId: 'an', connectionId: 'laptop' });

    expect(events.published).toEqual([]);
  });

  it('a lingering dead connection (heartbeat older than 2 minutes) does not suppress a fresh one', async () => {
    const connections = new FakeConnectionRepository();
    const events = new RecordingEventPublisher();
    connections.seedConnection('an', 'ghost', ago(5 * 60_000)); // app killed, $disconnect has not fired
    await connections.register('an', 'fresh', NOW);

    await trackConnectionOpened({ connections, events, clock }, { userId: 'an', connectionId: 'fresh' });

    expect(published(events)).toHaveLength(1);
    expect(published(events)[0]?.online).toBe(true);
  });

  it('is a no-op without a bus, and never throws when the bus does', async () => {
    const connections = new FakeConnectionRepository();
    await connections.register('an', 'c1', NOW);

    await expect(
      trackConnectionOpened({ connections, events: undefined, clock }, { userId: 'an', connectionId: 'c1' }),
    ).resolves.toBeUndefined();

    const throwing = {
      publish: async () => {
        throw new Error('bus down');
      },
    };
    await expect(
      trackConnectionOpened({ connections, events: throwing, clock }, { userId: 'an', connectionId: 'c1' }),
    ).resolves.toBeUndefined();
  });
});

describe('trackConnectionClosed', () => {
  it('announces offline when the last connection closed', async () => {
    const connections = new FakeConnectionRepository();
    const events = new RecordingEventPublisher();
    await connections.register('an', 'c1', ago(30_000));
    await connections.forget('c1');

    await trackConnectionClosed({ connections, events, clock }, { userId: 'an', connectionId: 'c1' });

    expect(published(events)).toEqual([
      expect.objectContaining({ type: 'PresenceChanged', userId: 'an', online: false }),
    ]);
  });

  it('announces nothing while another device is still live', async () => {
    const connections = new FakeConnectionRepository();
    const events = new RecordingEventPublisher();
    connections.seedConnection('an', 'laptop', ago(10_000));
    await connections.forget('phone');

    await trackConnectionClosed({ connections, events, clock }, { userId: 'an', connectionId: 'phone' });

    expect(events.published).toEqual([]);
  });

  it('ignores the closing connection even if the eventually consistent index still lists it', async () => {
    const connections = new FakeConnectionRepository();
    const events = new RecordingEventPublisher();
    connections.seedConnection('an', 'c1', ago(10_000)); // not forgotten: the index is stale

    await trackConnectionClosed({ connections, events, clock }, { userId: 'an', connectionId: 'c1' });

    expect(published(events)).toHaveLength(1);
  });

  it('a remaining connection that is long dead does not keep the person online', async () => {
    const connections = new FakeConnectionRepository();
    const events = new RecordingEventPublisher();
    connections.seedConnection('an', 'ghost', ago(10 * 60_000));

    await trackConnectionClosed({ connections, events, clock }, { userId: 'an', connectionId: 'c1' });

    expect(published(events)).toHaveLength(1);
    expect(published(events)[0]?.online).toBe(false);
  });
});
