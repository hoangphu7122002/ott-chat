import {
  appError,
  err,
  ErrorCode,
  forbidden,
  invalid,
  notFound,
  ok,
  uuidv7,
  type AppError,
  type Clock,
  type RateLimiter,
  type Result,
} from '@ott/kernel';
import type { PollDto } from '@chat/contract/api/poll.js';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import { isPollClosed, voteForOptions } from '@chat/domain/poll.js';
import type {
  BlockChecker,
  ConversationRepository,
  EventPublisher,
  MembershipRepository,
  MessageRepository,
  PollRepository,
} from './ports.js';
import { pollViewOf } from './poll-view.js';
import { ChatRate, takeRate } from './rate-rules.js';
import { refuseAcrossBlock } from './refuse-across-block.js';

export interface VotePollInput {
  readonly conversationId: string;
  readonly messageId: string;
  readonly callerId: string;
  readonly optionIds: readonly string[];
}

export interface PollPorts {
  conversations: ConversationRepository;
  memberships: MembershipRepository;
  messages: MessageRepository;
  polls: PollRepository;
  events?: EventPublisher | undefined;
  /** D-120 — a vote across a block is refused like a reaction. Absent fails closed for a direct conversation. */
  blocks?: BlockChecker | undefined;
  limiter?: RateLimiter | undefined;
  clock: Clock;
}

/**
 * The poll message `callerId` may act on, or the reason not — shared by voting and
 * closing so the two cannot disagree about who may touch a poll.
 *
 * - a **live member** (chat's own table, AGENTS rule 12) — a former member keeps
 *   read access (D-163) but cannot vote;
 * - not across a block, in a direct conversation (D-120);
 * - the message exists, is in **this** conversation (a mismatched `:id` is not a
 *   way to reach another conversation's poll), is not deleted, and is a poll;
 * - sent after the caller joined (FR-2.3, the membership floor): a poll the caller
 *   cannot read in history is not one they may vote on by guessing its id;
 * - **not retracted** (FR-5.6): a withdrawn poll takes no votes, and a moderation
 *   retraction ends it for everyone.
 */
export const findPollFor = async (
  ports: Pick<PollPorts, 'conversations' | 'memberships' | 'messages' | 'blocks'>,
  input: { conversationId: string; messageId: string; callerId: string },
) => {
  const membership = await ports.memberships.find(input.conversationId, input.callerId);
  if (!membership.ok) return membership;
  if (membership.value === null || isMembershipDeleted(membership.value)) {
    return err(forbidden('not a member of this conversation'));
  }

  const conversation = await ports.conversations.findById(input.conversationId);
  if (!conversation.ok) return conversation;
  const blocked = await refuseAcrossBlock(ports.blocks, conversation.value, input.callerId);
  if (!blocked.ok) return blocked;

  const found = await ports.messages.findById(input.messageId);
  if (!found.ok) return found;
  const message = found.value;
  if (message.deletedAt !== null || message.conversationId !== input.conversationId) {
    return err(notFound('message'));
  }
  if (message.kind.value !== 'poll' || message.poll === undefined || message.poll === null) {
    return err(invalid('that message is not a poll'));
  }
  if (message.seq <= membership.value.joinedAtSeq) return err(notFound('message'));
  if (message.retractedAt !== null) return err(invalid('this poll was retracted'));
  return ok({ message, poll: message.poll });
};

const closedPoll = (): AppError => appError(ErrorCode.Conflict, 'this poll is closed');

/**
 * FR-5.17, D-179: set the caller's vote on a poll — their **whole** choice, so
 * casting, changing and withdrawing (`optionIds: []`) are one operation and a
 * retry is idempotent.
 *
 * **Single choice lives here** (`voteForOptions`), not in the database: the table's
 * key is `(poll, voter, option)` (D-105), so a second option for one voter is
 * refused by this code, and `PollRepository.setVotes` replaces the voter's rows
 * under the poll's row lock so two of their devices cannot leave two.
 *
 * Answers the poll as the caller now sees it. Publishes `PollChanged` (best-effort,
 * after the commit) so every open screen updates; the voter's own response already
 * has the new tally.
 */
export const votePoll = async (
  ports: PollPorts,
  input: VotePollInput,
): Promise<Result<PollDto, AppError>> => {
  const limited = await takeRate(ports.limiter, ChatRate.vote, input.callerId);
  if (!limited.ok) return limited;

  const target = await findPollFor(ports, input);
  if (!target.ok) return target;
  const { poll } = target.value;

  const now = ports.clock.now();
  if (isPollClosed(poll, now)) return err(closedPoll());

  const chosen = voteForOptions(poll, input.optionIds);
  if (!chosen.ok) return chosen;

  const set = await ports.polls.setVotes(input.messageId, input.callerId, chosen.value, now);
  if (!set.ok) return set;

  await publishPollChanged(ports, input, 'voted', now);

  const votes = await ports.polls.votesFor([input.messageId]);
  if (!votes.ok) return votes;
  return ok(pollViewOf(poll, votes.value.get(input.messageId) ?? [], input.callerId));
};

export const publishPollChanged = async (
  ports: Pick<PollPorts, 'events'>,
  input: { conversationId: string; messageId: string; callerId: string },
  change: 'voted' | 'closed',
  now: Date,
): Promise<void> => {
  const { events } = ports;
  if (events === undefined) return;
  const event: ChatEvent = {
    type: 'PollChanged',
    eventId: uuidv7(),
    occurredAt: now.toISOString(),
    messageId: input.messageId,
    conversationId: input.conversationId,
    actorId: input.callerId,
    change,
  };
  // Best-effort, same guard as `setReaction`: the vote is committed, a broken bus must not undo it.
  await events.publish(event).catch(() => undefined);
};
