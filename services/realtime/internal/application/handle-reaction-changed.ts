import type { AppError, Result } from '@ott/kernel';
import type { ReactionAddedEvent } from '@chat/contract/events/reaction-added.js';
import type { ReactionRemovedEvent } from '@chat/contract/events/reaction-removed.js';
import { announceReaction } from './announce-reaction.js';
import { HANDLER_NAME, type ConnectionPoster, type ConnectionRepository, type EventStore } from './ports.js';

/**
 * The realtime consumer's job for a reaction changing in either direction
 * — `ReactionAdded` or `ReactionRemoved`: give `announceReaction` a caller,
 * same shape `handleMessageSent` gives `announceMessage`. Insert-before-act
 * (D-56): the event is claimed before anything else.
 *
 * D-129: the event carries the message's whole reaction list after the
 * change and every current member, so "added" and "removed" are the same job
 * and nothing is read from chat. An old thin event (no `reactions` or
 * `memberIds`) is acknowledged and ignored — not a batch failure.
 */
export async function handleReactionChanged(
  ports: { events: EventStore; connections: ConnectionRepository; poster: ConnectionPoster },
  event: ReactionAddedEvent | ReactionRemovedEvent,
): Promise<Result<void, AppError>> {
  const claim = await ports.events.claim(event.eventId, HANDLER_NAME);
  if (!claim.ok) return claim;
  if (claim.value === 'duplicate') return { ok: true, value: undefined };

  if (event.reactions === undefined || event.memberIds === undefined) return { ok: true, value: undefined };

  return announceReaction(ports, {
    conversationId: event.conversationId,
    messageId: event.messageId,
    memberIds: event.memberIds,
    reactions: event.reactions,
  });
}
