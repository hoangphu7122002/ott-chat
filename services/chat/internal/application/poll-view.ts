import { ok, type AppError, type Result } from '@ott/kernel';
import type { PollDto, PollVoteRowDto } from '@chat/contract/api/poll.js';
import { tallyPoll } from '@chat/contract/api/poll.js';
import type { Message } from '@chat/domain/message.js';
import type { Poll } from '@chat/domain/poll.js';
import type { PollRepository } from './ports.js';

/**
 * A poll's definition as the wire shows it, with **no votes counted** — what a
 * message carries before anyone has voted, and what an event carries so realtime
 * can tally per recipient (`contract/events/poll-changed.ts`).
 */
export const emptyPollDto = (poll: Poll): PollDto => ({
  multiple: poll.multiple,
  anonymous: poll.anonymous,
  ...(poll.closesAt === null ? {} : { closesAt: poll.closesAt.toISOString() }),
  ...(poll.closedAt === null ? {} : { closedAt: poll.closedAt.toISOString() }),
  options: poll.options.map((option) => ({ id: option.id, text: option.text, count: 0, mine: false })),
  voterCount: 0,
});

/** The poll as `viewerId` sees it: the definition and every vote counted, `mine` theirs. */
export const pollViewOf = (poll: Poll, votes: readonly PollVoteRowDto[], viewerId: string): PollDto =>
  tallyPoll(emptyPollDto(poll), votes, viewerId);

/**
 * The tallies for the polls among `messages`, as `viewerId` sees them — **one
 * query for the whole page**, and none when the page holds no live poll (the
 * overwhelmingly common case on a history read). A retracted poll is skipped: its
 * question and options are withdrawn, so the wire carries no poll at all.
 *
 * Absent `polls` port (an environment not given one): an empty map, so a poll
 * reads as having no votes yet rather than failing the page — the same
 * deploy-partial rule `reactions` follows.
 */
export const loadPollViews = async (
  ports: { polls?: PollRepository | undefined },
  messages: readonly Message[],
  viewerId: string,
): Promise<Result<ReadonlyMap<string, PollDto>, AppError>> => {
  const polls = messages.filter(
    (message): message is Message & { poll: Poll } =>
      message.kind.value === 'poll' &&
      message.retractedAt === null &&
      message.poll !== undefined &&
      message.poll !== null,
  );
  if (ports.polls === undefined || polls.length === 0) return ok(new Map());

  const votes = await ports.polls.votesFor(polls.map((message) => message.id));
  if (!votes.ok) return votes;
  return ok(
    new Map(
      polls.map((message) => [
        message.id,
        pollViewOf(message.poll, votes.value.get(message.id) ?? [], viewerId),
      ]),
    ),
  );
};
