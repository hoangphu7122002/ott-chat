import { fixedClock } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import type { PresenceChangedEvent } from '@chat/contract/events/presence-changed.js';
import { PRESENCE_OFFLINE_DEBOUNCE_MS } from '@chat/contract/events/presence-changed.js';
import { handlePresenceChanged } from '@realtime/application/handle-presence-changed.js';
import {
  createOnlineConnectionsSource,
  ONLINE_CONNECTIONS_TTL_MS,
} from '@realtime/application/online-connections-source.js';
import {
  FakeConnectionPoster,
  FakeConnectionRepository,
  FakePresenceConnections,
  RecordingSleeper,
} from '@realtime/tests/unit/fakes.js';

const NOW = new Date('2026-01-01T00:10:00.000Z');
const clock = fixedClock(NOW);
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);

const event = (overrides: Partial<PresenceChangedEvent> = {}): PresenceChangedEvent => ({
  type: 'PresenceChanged',
  eventId: 'e1',
  occurredAt: NOW.toISOString(),
  userId: 'an',
  online: true,
  audienceIds: ['binh', 'chi'],
  ...overrides,
});

function setup(poster = new FakeConnectionPoster()) {
  const presence = new FakePresenceConnections();
  const sleeper = new RecordingSleeper();
  const connections = new FakeConnectionRepository();
  const online = createOnlineConnectionsSource({ connections: presence, clock });
  return {
    presence,
    sleeper,
    connections,
    poster,
    online,
    ports: { connections, poster, presence, online, clock, sleeper },
  };
}

const postedTo = (poster: FakeConnectionPoster): string[] => poster.posted.map((p) => p.connectionId).sort();

// FR-3.10, D-181
describe('handlePresenceChanged', () => {
  it('sends a presence frame to every connection of every audience friend who is online — across devices', async () => {
    const { presence, poster, ports } = setup();
    presence
      .seed('an', 'c-an', ago(5_000)) // the subject
      .seed('binh', 'c-binh-phone', ago(5_000))
      .seed('binh', 'c-binh-laptop', ago(40_000))
      .seed('chi', 'c-chi', ago(10_000));

    const result = await handlePresenceChanged(ports, event());

    expect(result.ok).toBe(true);
    expect(postedTo(poster)).toEqual(['c-binh-laptop', 'c-binh-phone', 'c-chi']);
    for (const { frame } of poster.posted) {
      expect(frame).toEqual({ type: 'presence', userId: 'an', online: true });
    }
  });

  it('is not widened: an online person who is not in the audience (not a friend, blocked, hiding) gets nothing', async () => {
    const { presence, poster, ports } = setup();
    presence
      .seed('an', 'c-an', ago(5_000))
      .seed('binh', 'c-binh', ago(5_000))
      .seed('stranger', 'c-stranger', ago(1_000))
      .seed('blocked-friend', 'c-blocked', ago(1_000));

    await handlePresenceChanged(ports, event({ audienceIds: ['binh'] }));

    expect(postedTo(poster)).toEqual(['c-binh']);
  });

  it('is narrowed to friends who are online: an offline friend (dead heartbeat) gets nothing', async () => {
    const { presence, poster, ports } = setup();
    presence
      .seed('an', 'c-an', ago(5_000))
      .seed('binh', 'c-binh', ago(5_000))
      .seed('chi', 'c-chi-dead', ago(10 * 60_000));

    await handlePresenceChanged(ports, event());

    expect(postedTo(poster)).toEqual(['c-binh']);
  });

  it('never tells the subject about themselves, even if their id is in the audience', async () => {
    const { presence, poster, ports } = setup();
    presence.seed('an', 'c-an', ago(5_000));

    await handlePresenceChanged(ports, event({ audienceIds: ['an'] }));

    expect(poster.posted).toEqual([]);
  });

  it('an event with no audience (or an empty one) sends nothing and reads nothing', async () => {
    const { presence, poster, ports } = setup();
    presence.seed('binh', 'c-binh', ago(5_000));
    const bare: PresenceChangedEvent = {
      type: 'PresenceChanged',
      eventId: 'e-bare',
      occurredAt: NOW.toISOString(),
      userId: 'an',
      online: true,
    };

    expect((await handlePresenceChanged(ports, bare)).ok).toBe(true);
    expect((await handlePresenceChanged(ports, event({ audienceIds: [] }))).ok).toBe(true);

    expect(poster.posted).toEqual([]);
    expect(presence.scans).toBe(0);
  });

  it('forgets a connection that cannot be posted to, and carries on with the rest', async () => {
    const poster = new FakeConnectionPoster(new Set(['c-dead']), new Set(['c-throws']));
    const { presence, connections, ports } = setup(poster);
    presence
      .seed('an', 'c-an', ago(5_000))
      .seed('binh', 'c-dead', ago(5_000))
      .seed('binh', 'c-throws', ago(5_000))
      .seed('chi', 'c-chi', ago(5_000));

    const result = await handlePresenceChanged(ports, event());

    expect(result.ok).toBe(true);
    expect(poster.posted.map((p) => p.connectionId)).toContain('c-chi');
    expect(connections.forgotten.sort()).toEqual(['c-dead', 'c-throws']);
  });
});

describe('offline: the debounce', () => {
  it('waits out the rest of the 8 s window, counted from when it happened', async () => {
    const { presence, sleeper, ports } = setup();
    presence.seed('binh', 'c-binh', ago(5_000));

    await handlePresenceChanged(ports, event({ online: false, occurredAt: ago(3_000).toISOString() }));

    expect(sleeper.slept).toEqual([PRESENCE_OFFLINE_DEBOUNCE_MS - 3_000]);
  });

  it('does not wait at all for an event that is already older than the window', async () => {
    const { presence, sleeper, ports } = setup();
    presence.seed('binh', 'c-binh', ago(5_000));

    await handlePresenceChanged(ports, event({ online: false, occurredAt: ago(60_000).toISOString() }));

    expect(sleeper.slept).toEqual([]);
  });

  it('never waits longer than the window, whatever its timestamp says (clock skew)', async () => {
    const { presence, sleeper, ports } = setup();
    presence.seed('binh', 'c-binh', ago(5_000));

    await handlePresenceChanged(
      ports,
      event({ online: false, occurredAt: new Date(NOW.getTime() + 10 * 60_000).toISOString() }),
    );
    await handlePresenceChanged(ports, event({ online: false, occurredAt: 'not a date' }));

    expect(sleeper.slept).toEqual([PRESENCE_OFFLINE_DEBOUNCE_MS, PRESENCE_OFFLINE_DEBOUNCE_MS]);
  });

  it('sends the offline frame when nothing changed during the wait', async () => {
    const { presence, poster, ports } = setup();
    presence.seed('binh', 'c-binh', ago(5_000)); // the subject has no connection left

    await handlePresenceChanged(ports, event({ online: false }));

    expect(poster.posted).toEqual([
      { connectionId: 'c-binh', frame: { type: 'presence', userId: 'an', online: false } },
    ]);
  });

  it('flapping: a reconnect inside the window sends NOTHING — neither the offline nor a correction', async () => {
    const { presence, sleeper, poster, ports } = setup();
    presence.seed('binh', 'c-binh', ago(5_000));
    sleeper.onSleep = () => presence.seed('an', 'c-an-again', NOW); // the page finished reloading

    await handlePresenceChanged(ports, event({ online: false }));

    expect(poster.posted).toEqual([]);
  });

  it('a second device that is still live means the person did not go offline: nothing is sent', async () => {
    const { presence, poster, ports } = setup();
    presence.seed('an', 'c-laptop', ago(5_000)).seed('binh', 'c-binh', ago(5_000));

    await handlePresenceChanged(ports, event({ online: false }));

    expect(poster.posted).toEqual([]);
  });

  it('a late "online" for someone who has since gone is dropped: the state is checked, not trusted', async () => {
    const { presence, poster, ports } = setup();
    presence.seed('binh', 'c-binh', ago(5_000)); // `an` holds no connection now

    await handlePresenceChanged(ports, event({ online: true }));

    expect(poster.posted).toEqual([]);
  });

  it('an online event is sent at once, with no wait', async () => {
    const { presence, sleeper, ports } = setup();
    presence.seed('an', 'c-an', ago(1_000)).seed('binh', 'c-binh', ago(5_000));

    await handlePresenceChanged(ports, event({ online: true }));

    expect(sleeper.slept).toEqual([]);
  });
});

describe('who is connected is read once for a burst (D-182)', () => {
  it('ten events in a row cost one scan of the table', async () => {
    const { presence, ports } = setup();
    presence.seed('an', 'c-an', ago(1_000)).seed('binh', 'c-binh', ago(1_000));

    for (let i = 0; i < 10; i += 1) await handlePresenceChanged(ports, event({ eventId: `e${i}` }));

    expect(presence.scans).toBe(1);
  });

  it('and is read again once its 15 s have passed', async () => {
    let t = NOW.getTime();
    const moving = { now: () => new Date(t) };
    const presence = new FakePresenceConnections();
    const online = createOnlineConnectionsSource({ connections: presence, clock: moving });

    await online.current();
    t += ONLINE_CONNECTIONS_TTL_MS - 1;
    await online.current();
    expect(presence.scans).toBe(1);
    t += 1;
    await online.current();
    expect(presence.scans).toBe(2);
  });
});
