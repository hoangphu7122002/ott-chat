import type { AppError, Result } from '@ott/kernel';
import type { ReactionAddedEvent } from '@chat/contract/events/reaction-added.js';
import type { ReactionRemovedEvent } from '@chat/contract/events/reaction-removed.js';
import { announceReaction } from './announce-reaction.js';
import {
  HANDLER_NAME,
  type ConnectionPoster,
  type ConnectionRepository,
  type EventStore,
  type MembershipRepository,
  type ReactionRepository,
} from './ports.js';

/**
 * The realtime consumer's job for a reaction changing in either direction
 * — `ReactionAdded` or `ReactionRemoved` (release #7 T1, widened in #8): give
 * `announceReaction` a caller, same shape `handleMessageSent` gives
 * `announceMessage`. Insert-before-act (D-56): the event is claimed before
 * anything else, so a crash between claiming and announcing is retried from
 * scratch.
 *
 * **No message lookup here** — unlike `handleMessageSent`, this event's own
 * `messageId`/`conversationId` are enough: `announceReaction` re-reads
 * `chat.reactions` fresh (the whole current summary, never a delta), so
 * there is nothing about the *message itself* this consumer needs to fetch.
 * The event's `reaction`/`reactorId` fields exist for chat's own event
 * contract and for other consumers (`notification`'s FR-8.2 coalescing);
 * this one only needs to know *which* message changed.
 */
export async function handleReactionChanged(
  ports: {
    events: EventStore;
    reactions: ReactionRepository;
    memberships: MembershipRepository;
    connections: ConnectionRepository;
    poster: ConnectionPoster;
  },
  event: ReactionAddedEvent | ReactionRemovedEvent,
): Promise<Result<void, AppError>> {
  const claim = await ports.events.claim(event.eventId, HANDLER_NAME);
  if (!claim.ok) return claim;
  if (claim.value === 'duplicate') return { ok: true, value: undefined };

  return announceReaction(ports, { conversationId: event.conversationId, messageId: event.messageId });
}
