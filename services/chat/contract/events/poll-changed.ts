import type { MessageDto } from '@chat/contract/api/message.js';
import type { PollVoteRowDto } from '@chat/contract/api/poll.js';
import type { EventEnvelope } from './envelope.js';

/**
 * A vote was cast, changed or withdrawn, or a poll was closed (FR-5.17, D-179).
 *
 * Same shape and same reasoning as `ReactionAdded`: realtime rebroadcasts the
 * poll's **whole** current tally, never a delta, so a vote and a close are one job
 * and one event. Nobody else acts on it — analytics counts the poll when it is
 * sent (`MessageSent`), notification does not tell anyone about a vote — and both
 * must acknowledge and ignore it.
 */
export interface PollChangedEvent extends EventEnvelope {
  readonly type: 'PollChanged';
  readonly messageId: string;
  readonly conversationId: string;
  /** Who voted or closed. */
  readonly actorId: string;
  readonly change: 'voted' | 'closed';

  /**
   * D-129 — added by the publisher from chat's store (`store/event-enricher.ts`),
   * never by a use case. `message.poll` is the poll with **no** tally; realtime
   * tallies `votes` per recipient with `tallyPoll`. Optional so an event
   * published before enrichment still parses (and is ignored).
   */
  readonly message?: MessageDto;
  /** Every vote on the poll after this change. */
  readonly votes?: readonly PollVoteRowDto[];
  /** Every current member of the conversation. */
  readonly memberIds?: readonly string[];
}
