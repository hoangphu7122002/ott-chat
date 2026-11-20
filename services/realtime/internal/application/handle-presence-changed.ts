import { appError, err, ErrorCode, ok, type AppError, type Clock, type Result } from '@ott/kernel';
import { PRESENCE_ONLINE_WINDOW_MS } from '@chat/contract/api/presence.js';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import {
  PRESENCE_OFFLINE_DEBOUNCE_MS,
  type PresenceChangedEvent,
} from '@chat/contract/events/presence-changed.js';
import type {
  ConnectionPoster,
  ConnectionRepository,
  OnlineConnectionsSource,
  PresenceConnections,
  Sleeper,
} from './ports.js';

/**
 * The realtime consumer's job for `PresenceChanged` (FR-3.10, D-181): one `PresenceFrame` to
 * every connection of every **eligible friend who is online right now**.
 *
 * - **Who may be told is not decided here.** `audienceIds` came from chat's publisher: the
 *   person's accepted friends minus blocks in either direction minus anyone hiding last seen /
 *   online on either side (D-173). This consumer can only *narrow* that list — by who is
 *   connected — never widen it, and has no friend, block or privacy knowledge of its own.
 * - **Online friends only.** The audience is intersected with the connections of everyone live
 *   (`OnlineConnectionsSource`, one cached read of the whole table, D-182): an offline friend
 *   gets nothing, and there is no per-friend lookup and no subscription table.
 * - **Debounce.** An "offline" is held until `PRESENCE_OFFLINE_DEBOUNCE_MS` after it happened.
 *   A page reload closes the last socket and opens another a second later; telling every friend
 *   "offline" and then "online" for that is noise.
 * - **The truth is re-read before anything is sent.** Events are unordered and an offline one is
 *   late on purpose, so the frame goes only if the person's connections still agree with the
 *   event (`online` ⇔ a live connection exists). A flap inside the window therefore sends
 *   nothing for the "offline", and a stale event from before a reconnect is dropped.
 * - **Not claimed in `processed_events`** (D-56): the frame sets a state, a client applies it
 *   twice with no effect, and the state is verified at send time, so a redelivery is harmless.
 *   Skipping the claim keeps a presence flip (the most frequent event on the bus) off the
 *   database.
 *
 * Same "forget and move on" contract as `announceRead` for a dead connection (D-110): a failed
 * push never fails the event.
 */
export async function handlePresenceChanged(
  ports: {
    connections: ConnectionRepository;
    poster: ConnectionPoster;
    presence: PresenceConnections;
    online: OnlineConnectionsSource;
    clock: Clock;
    sleeper: Sleeper;
  },
  event: PresenceChangedEvent,
): Promise<Result<void, AppError>> {
  const audience = new Set((event.audienceIds ?? []).filter((id) => id !== event.userId));
  if (audience.size === 0) return ok(undefined);

  if (!event.online) {
    const occurredAt = Date.parse(event.occurredAt);
    const waited = Number.isNaN(occurredAt) ? 0 : ports.clock.now().getTime() - occurredAt;
    // Clamped both ways: an event already older than the window waits not at all, and a
    // timestamp in the future (clock skew) can never make the Lambda wait longer than the window.
    const remaining = Math.min(PRESENCE_OFFLINE_DEBOUNCE_MS, PRESENCE_OFFLINE_DEBOUNCE_MS - waited);
    if (remaining > 0) await ports.sleeper.sleep(remaining);
  }

  const since = new Date(ports.clock.now().getTime() - PRESENCE_ONLINE_WINDOW_MS);
  const live = await ports.presence.hasLiveConnection(event.userId, since);
  if (!live.ok) return live;
  if (live.value !== event.online) return ok(undefined); // changed again: the later event speaks for it

  const connections = await ports.online.current();
  if (!connections.ok) return connections;

  const frame: SocketFrame = { type: 'presence', userId: event.userId, online: event.online };

  await Promise.all(
    connections.value
      .filter((connection) => audience.has(connection.userId))
      .map(async (connection) => {
        const posted = await ports.poster
          .post(connection.connectionId, frame)
          .catch((): Result<void, AppError> => err(appError(ErrorCode.Internal, 'poster threw')));
        if (!posted.ok) await ports.connections.forget(connection.connectionId);
      }),
  );

  return ok(undefined);
}
