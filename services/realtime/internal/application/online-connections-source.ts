import { createTtlCache, type Clock } from '@ott/kernel';
import { PRESENCE_ONLINE_WINDOW_MS } from '@chat/contract/api/presence.js';
import type { OnlineConnection, OnlineConnectionsSource, PresenceConnections } from './ports.js';

/**
 * D-182 — how long one read of "who is connected" is reused by this container. A burst of
 * presence events (a morning when everyone opens the app) then costs one table read, not one
 * per event. Same number as the friends-online pull's cache in `chat`, for the same reason: it
 * is well under the 60 s clients re-pull at and the 2-minute window "online" already allows.
 *
 * **Cost of the choice:** a friend who connected in the last 15 s is not yet in the answer and
 * misses a push that arrives in that window; their own pull when the screen opens (and the
 * 60-second refresh) covers them.
 */
export const ONLINE_CONNECTIONS_TTL_MS = 15_000;

export const createOnlineConnectionsSource = (ports: {
  connections: PresenceConnections;
  clock: Clock;
  ttlMs?: number;
}): OnlineConnectionsSource => {
  const cache = createTtlCache<'all', readonly OnlineConnection[]>({
    clock: ports.clock,
    ttlMs: ports.ttlMs ?? ONLINE_CONNECTIONS_TTL_MS,
    maxEntries: 1,
  });
  return {
    current: () =>
      cache.get('all', () =>
        ports.connections.listOnline(new Date(ports.clock.now().getTime() - PRESENCE_ONLINE_WINDOW_MS)),
      ),
  };
};
