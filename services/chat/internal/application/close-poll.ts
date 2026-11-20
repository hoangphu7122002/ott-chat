import { err, forbidden, ok, type AppError, type Result } from '@ott/kernel';
import type { PollDto } from '@chat/contract/api/poll.js';
import { pollViewOf } from './poll-view.js';
import { ChatRate, takeRate } from './rate-rules.js';
import { findPollFor, publishPollChanged, type PollPorts } from './vote-poll.js';

export interface ClosePollInput {
  readonly conversationId: string;
  readonly messageId: string;
  readonly callerId: string;
}

/**
 * FR-5.17, D-179: the creator closes their poll by hand. Only the sender of the poll
 * message may — not a group admin, not another member — because the creator is who
 * promised the poll's terms. **Idempotent**: closing a closed poll (by hand or by
 * its time) answers the poll as it is, with the first close time kept, and
 * publishes nothing.
 *
 * Votes already cast stay and are shown; closing only stops new ones.
 */
export const closePoll = async (
  ports: PollPorts,
  input: ClosePollInput,
): Promise<Result<PollDto, AppError>> => {
  const limited = await takeRate(ports.limiter, ChatRate.vote, input.callerId);
  if (!limited.ok) return limited;

  const target = await findPollFor(ports, input);
  if (!target.ok) return target;
  const { message, poll } = target.value;
  if (message.senderId !== input.callerId) return err(forbidden('only the creator can close a poll'));

  const now = ports.clock.now();
  const alreadyClosed = poll.closedAt !== null;
  if (!alreadyClosed) {
    const closed = await ports.polls.close(input.messageId, now);
    if (!closed.ok) return closed;
    await publishPollChanged(ports, input, 'closed', now);
  }

  const votes = await ports.polls.votesFor([input.messageId]);
  if (!votes.ok) return votes;
  const closedPoll = alreadyClosed ? poll : { ...poll, closedAt: now };
  return ok(pollViewOf(closedPoll, votes.value.get(input.messageId) ?? [], input.callerId));
};
