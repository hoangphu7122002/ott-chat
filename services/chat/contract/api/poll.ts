/**
 * Polls (FR-5.17, D-179). A poll is a message of kind `poll`: its `body` is the
 * question, and `MessageDto.poll` carries the options and the tally. Defined once
 * and imported by the chat service, realtime's socket push and the web client
 * (D-68), so the tally a socket frame carries and the one a history read carries
 * are computed by the same function and cannot drift.
 */

/** Limits the server enforces and a client uses to decide what to offer. */
export const POLL_LIMITS = {
  minOptions: 2,
  maxOptions: 10,
  /** The question, i.e. `body`, in characters. */
  maxQuestionChars: 300,
  maxOptionChars: 100,
  /** A close time further away than this is refused. */
  maxOpenMs: 30 * 24 * 60 * 60 * 1000,
} as const;

/** `PUT /conversations/:id/messages/:messageId/poll/votes` — the caller's complete choice. */
export interface VotePollRequest {
  /**
   * **Replaces** the caller's previous vote as a whole, so changing a vote and
   * casting one are the same request and a retry is idempotent. `[]` withdraws
   * the vote. At most one id unless the poll allows multiple choices.
   */
  readonly optionIds: readonly string[];
}

/** What a client asks for when it sends a poll: the question is `SendMessageRequest.body`. */
export interface CreatePollRequest {
  /** 2..10 distinct, non-empty options, each at most `POLL_LIMITS.maxOptionChars` characters. */
  readonly options: readonly string[];
  /** Default `false`: single choice. */
  readonly multiple?: boolean;
  /** Default `false`. An anonymous poll never tells anyone who voted for what. */
  readonly anonymous?: boolean;
  /** ISO time after which no vote is accepted; at most `POLL_LIMITS.maxOpenMs` ahead. */
  readonly closesAt?: string;
}

export interface PollOptionDto {
  /** Stable within the poll: `o1` … `o10`. */
  readonly id: string;
  readonly text: string;
  /** How many people chose this option. */
  readonly count: number;
  /** The reader chose this option. The one field that differs per reader. */
  readonly mine: boolean;
  /**
   * Who chose it. **Absent on an anonymous poll**, so the server never sends
   * what the poll promised not to show.
   */
  readonly voterIds?: readonly string[];
}

export interface PollDto {
  readonly multiple: boolean;
  readonly anonymous: boolean;
  /** Scheduled close; votes at or after this are refused. */
  readonly closesAt?: string;
  /** Set when the creator closed it by hand. */
  readonly closedAt?: string;
  readonly options: readonly PollOptionDto[];
  /** Distinct people who voted (not the sum of option counts when `multiple`). */
  readonly voterCount: number;
}

/**
 * Closed means "no vote is accepted". Derived from the two timestamps with the
 * reader's clock, never a flag the server must remember to flip, so a poll that
 * reaches its time closes on every screen at once without a frame.
 */
export const isPollClosed = (poll: Pick<PollDto, 'closesAt' | 'closedAt'>, nowMs: number): boolean =>
  poll.closedAt !== undefined || (poll.closesAt !== undefined && Date.parse(poll.closesAt) <= nowMs);

/** One vote as the store holds it, and as an event carries it. */
export interface PollVoteRowDto {
  readonly userId: string;
  readonly optionId: string;
}

/**
 * The tally of `votes` over `base`'s options, for `viewerId`. A vote for an
 * option the poll does not have is ignored; a person counts once per option
 * however many rows say so. Pure: realtime calls it once per recipient.
 */
export const tallyPoll = (base: PollDto, votes: readonly PollVoteRowDto[], viewerId: string): PollDto => {
  const byOption = new Map<string, Set<string>>(base.options.map((option) => [option.id, new Set<string>()]));
  const voters = new Set<string>();
  for (const vote of votes) {
    const chosen = byOption.get(vote.optionId);
    if (chosen === undefined) continue;
    chosen.add(vote.userId);
    voters.add(vote.userId);
  }
  return {
    ...base,
    voterCount: voters.size,
    options: base.options.map((option) => {
      const chosen = byOption.get(option.id) ?? new Set<string>();
      return {
        id: option.id,
        text: option.text,
        count: chosen.size,
        mine: chosen.has(viewerId),
        ...(base.anonymous ? {} : { voterIds: [...chosen] }),
      };
    }),
  };
};
