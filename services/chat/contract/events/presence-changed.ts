import type { EventEnvelope } from './envelope.js';

/**
 * How long a person must stay without a live connection before their friends are told they are
 * gone (FR-3.10, D-181). A page reload or a flaky network closes the last socket and opens a new
 * one a second later; telling every friend "offline" and then "online" for that is noise.
 *
 * Consumed by `realtime`, which waits out the rest of the window after the event's `occurredAt`
 * and then checks the person's connections again before it sends anything.
 */
export const PRESENCE_OFFLINE_DEBOUNCE_MS = 8_000;

/**
 * A person's **first** connection opened or their **last** one closed (FR-3.10, D-181) — never
 * a second device joining or leaving. Published by the chat WebSocket function, `$connect` and
 * `$disconnect`.
 *
 * **Consumed by `realtime` alone**, which turns it into a `PresenceFrame` for the friends who are
 * online right now. `notification`, `analytics` and the rest ignore it (the subscription filter
 * keeps it from reaching them at all).
 *
 * **A state, not a delta, checked before it is believed.** Events are not ordered (D-48) and an
 * offline one is deliberately late, so realtime sends a frame only if the person's connections
 * agree with `online` at that moment, and the frame sets a state a client can apply twice.
 *
 * **Never published across a privacy line.** `audienceIds` is built by chat's publisher from its
 * own tables (D-129): the person's accepted friends, minus anyone either side has blocked, minus
 * everyone if the person hides their last seen / online, minus any friend who hides theirs
 * (reciprocal, D-173). realtime needs no friend, block or privacy knowledge of its own and
 * cannot widen the list.
 */
export interface PresenceChangedEvent extends EventEnvelope {
  readonly type: 'PresenceChanged';
  readonly userId: string;
  readonly online: boolean;

  /**
   * D-129 — who may be told, added by the publisher (adapters/outbound/store/event-enricher.ts),
   * never by a use case. Optional only so a thin draft type-checks before enrichment; an event
   * without it is acknowledged and sends nothing.
   */
  readonly audienceIds?: readonly string[];
}
