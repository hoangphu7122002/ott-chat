import type { DeliveredAdvancedEvent } from './delivered-advanced.js';
import type { MessageEditedEvent } from './message-edited.js';
import type { MessageRetractedEvent } from './message-retracted.js';
import type { MessageSentEvent } from './message-sent.js';
import type { PollChangedEvent } from './poll-changed.js';
import type { PresenceChangedEvent } from './presence-changed.js';
import type { ReactionAddedEvent } from './reaction-added.js';
import type { ReadAdvancedEvent } from './read-advanced.js';
import type { ReactionRemovedEvent } from './reaction-removed.js';

/**
 * Every event chat publishes onto the bus (release #5, T0). Discriminated by
 * `type`, the same pattern `contract/api/socket.ts` uses for `SocketFrame` —
 * a consumer switches on it once and gets a narrowed payload, and a third
 * event later is an addition to this union, never a breaking change to
 * either arm.
 */
export type ChatEvent =
  | MessageSentEvent
  | MessageEditedEvent
  | MessageRetractedEvent
  | ReactionAddedEvent
  | ReactionRemovedEvent
  | PollChangedEvent
  | ReadAdvancedEvent
  | DeliveredAdvancedEvent
  | PresenceChangedEvent;
