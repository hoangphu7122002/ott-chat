import { uuidv7, type Clock } from '@ott/kernel';
import { PRESENCE_ONLINE_WINDOW_MS } from '@chat/contract/api/presence.js';
import type { PresenceChangedEvent } from '@chat/contract/events/presence-changed.js';
import type { ConnectionRepository, EventPublisher } from './ports.js';

/**
 * FR-3.10, D-181 — announces a person's **first** connection and **last** disconnection, and
 * nothing in between. A second tab, a phone next to a laptop, a reconnect while another
 * socket is still up: no event, so a multi-device user never flaps.
 *
 * "Live" is the same notion as "online" everywhere else (FR-3.4): a connection whose heartbeat
 * is within two minutes. A killed app's connection lingers in the table until API Gateway's
 * `$disconnect` arrives, and while it lingers it must neither stop a fresh connection from
 * announcing "online" nor keep a person "online" after their real last socket closed.
 *
 * `connectionId` itself is always excluded from the check: the table's secondary index is
 * eventually consistent, so right after a `register` it may not list the new connection and
 * right after a `forget` it may still list the old one.
 *
 * **Best-effort, never throws, never fails the socket event.** Publishing is optional at this
 * seam (no bus in `make dev`); any failure is swallowed — the clients' 60-second pull heals a
 * missed announcement (D-182).
 */

const livenessSince = (clock: Clock): Date => new Date(clock.now().getTime() - PRESENCE_ONLINE_WINDOW_MS);

const announce = async (
  ports: { events: EventPublisher; clock: Clock },
  userId: string,
  online: boolean,
): Promise<void> => {
  const event: PresenceChangedEvent = {
    type: 'PresenceChanged',
    eventId: uuidv7(),
    occurredAt: ports.clock.now().toISOString(),
    userId,
    online,
  };
  // `publish` already answers a failure with a Result; this covers an adapter that throws outright.
  await ports.events.publish(event).catch(() => undefined);
};

/** After `register`: announce "online" if no other live connection of `userId` exists. */
export const trackConnectionOpened = async (
  ports: { connections: ConnectionRepository; events?: EventPublisher | undefined; clock: Clock },
  input: { userId: string; connectionId: string },
): Promise<void> => {
  const { events } = ports;
  if (events === undefined) return;
  try {
    const live = await ports.connections.listLiveConnectionIds(input.userId, livenessSince(ports.clock));
    if (!live.ok) return;
    if (live.value.some((connectionId) => connectionId !== input.connectionId)) return;
    await announce({ events, clock: ports.clock }, input.userId, true);
  } catch {
    // Presence is a nicety; the connection is already registered.
  }
};

/** After `forget`: announce "offline" if `userId` has no other live connection. */
export const trackConnectionClosed = async (
  ports: { connections: ConnectionRepository; events?: EventPublisher | undefined; clock: Clock },
  input: { userId: string; connectionId: string },
): Promise<void> => {
  const { events } = ports;
  if (events === undefined) return;
  try {
    const live = await ports.connections.listLiveConnectionIds(input.userId, livenessSince(ports.clock));
    if (!live.ok) return;
    if (live.value.some((connectionId) => connectionId !== input.connectionId)) return;
    await announce({ events, clock: ports.clock }, input.userId, false);
  } catch {
    // As above: the 60-second pull heals a missed "offline".
  }
};
