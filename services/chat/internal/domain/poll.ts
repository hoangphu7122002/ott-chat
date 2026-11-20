import { type AppError, type Result, err, invalid, ok } from '@ott/kernel';

/**
 * A poll's definition (FR-5.17, D-179, GLOSSARY "Poll"): what the creator fixed
 * when sending it. The question is the message's `body`; the votes are not here
 * (they change, and live in `chat.poll_votes`). Same shape as `PollDto` less the
 * tally, declared again because the domain may not import `contract/`;
 * `tests/unit/domain/poll.test.ts` pins the limits to `POLL_LIMITS`.
 */
export interface PollOption {
  /** `o1` … `o10`, assigned in order and never reused. */
  readonly id: string;
  readonly text: string;
}

export interface Poll {
  readonly options: readonly PollOption[];
  /** Several options may be chosen. Otherwise exactly one at a time. */
  readonly multiple: boolean;
  /** Nobody is told who voted for what. */
  readonly anonymous: boolean;
  /** Votes at or after this are refused; `null` = open until closed by hand. */
  readonly closesAt: Date | null;
  /** The creator closed it by hand; `null` = not closed. */
  readonly closedAt: Date | null;
}

export const POLL_MIN_OPTIONS = 2;
export const POLL_MAX_OPTIONS = 10;
export const POLL_MAX_QUESTION_CHARS = 300;
export const POLL_MAX_OPTION_CHARS = 100;
export const POLL_MAX_OPEN_MS = 30 * 24 * 60 * 60 * 1000;

export interface PollDraft {
  readonly options: readonly string[];
  readonly multiple?: boolean | undefined;
  readonly anonymous?: boolean | undefined;
  readonly closesAt?: Date | undefined;
}

/** Characters as a person counts them, not UTF-16 units. */
const length = (text: string): number => [...text].length;

/** The question is the message body: trimmed and validated here. */
export const validateQuestion = (question: string): Result<string, AppError> => {
  const trimmed = question.trim();
  if (trimmed.length === 0) return err(invalid('a poll needs a question'));
  if (length(trimmed) > POLL_MAX_QUESTION_CHARS) {
    return err(invalid(`a poll question is at most ${POLL_MAX_QUESTION_CHARS} characters`));
  }
  return ok(trimmed);
};

/**
 * What a poll may be, and nothing else: 2..10 options, each non-empty after
 * trimming and at most 100 characters, none equal to another (case-insensitively
 * — "Yes" and "yes" would be two buttons nobody can tell apart), and a close time
 * that is in the future but no further than 30 days. `now` is the caller's clock.
 *
 * Single choice is **not** a database constraint (D-105): it is enforced by
 * `voteForOptions` below and by the vote use case, in code.
 */
export const createPoll = (draft: PollDraft, now: Date): Result<Poll, AppError> => {
  const texts = draft.options.map((option) => option.trim());
  if (texts.length < POLL_MIN_OPTIONS || texts.length > POLL_MAX_OPTIONS) {
    return err(invalid(`a poll has ${POLL_MIN_OPTIONS} to ${POLL_MAX_OPTIONS} options`));
  }
  if (texts.some((text) => text.length === 0)) return err(invalid('a poll option may not be empty'));
  if (texts.some((text) => length(text) > POLL_MAX_OPTION_CHARS)) {
    return err(invalid(`a poll option is at most ${POLL_MAX_OPTION_CHARS} characters`));
  }
  if (new Set(texts.map((text) => text.toLocaleLowerCase())).size !== texts.length) {
    return err(invalid('poll options must be different from each other'));
  }

  let closesAt: Date | null = null;
  if (draft.closesAt !== undefined) {
    const at = draft.closesAt.getTime();
    if (!Number.isFinite(at)) return err(invalid('the close time is not a valid time'));
    if (at <= now.getTime()) return err(invalid('the close time must be in the future'));
    if (at - now.getTime() > POLL_MAX_OPEN_MS)
      return err(invalid('a poll may stay open for at most 30 days'));
    closesAt = draft.closesAt;
  }

  return ok({
    options: texts.map((text, index) => ({ id: `o${index + 1}`, text })),
    multiple: draft.multiple === true,
    anonymous: draft.anonymous === true,
    closesAt,
    closedAt: null,
  });
};

/** Voting is allowed only while a poll is open: not closed by hand, and before its close time. */
export const isPollClosed = (poll: Poll, now: Date): boolean =>
  poll.closedAt !== null || (poll.closesAt !== null && poll.closesAt.getTime() <= now.getTime());

/**
 * The option ids a vote may set, checked against the poll: every id is one of its
 * options, none repeated, and **at most one unless the poll is `multiple`** — the
 * single-choice rule, which only this code enforces. An empty list is allowed
 * (it withdraws the vote). Returned in the poll's own option order.
 */
export const voteForOptions = (
  poll: Poll,
  optionIds: readonly string[],
): Result<readonly string[], AppError> => {
  const unique = new Set(optionIds);
  if (unique.size !== optionIds.length) return err(invalid('an option may be chosen only once'));
  const known = new Set(poll.options.map((option) => option.id));
  if ([...unique].some((id) => !known.has(id))) return err(invalid('that is not an option of this poll'));
  if (!poll.multiple && unique.size > 1) return err(invalid('this poll allows one answer'));
  return ok(poll.options.map((option) => option.id).filter((id) => unique.has(id)));
};
