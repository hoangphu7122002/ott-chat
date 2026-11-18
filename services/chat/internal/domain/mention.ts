import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';

/**
 * One @mention in a message (FR-5.13, GLOSSARY "Mention"): who, and where their
 * `@name` token sits in the body.
 *
 * `start` and `length` are UTF-16 code units (what `String.prototype.slice`
 * counts), so the web client and this service agree without a conversion. The
 * range is **stored** with the message and never re-derived by searching the
 * body for a name: a display name can change after the message is sent, and
 * two members may share one — a search at read time would highlight the wrong
 * words or none.
 *
 * Same shape as `MentionDto` in the contract, which the domain may not import.
 */
export interface Mention {
  readonly userId: string;
  readonly start: number;
  readonly length: number;
}

/** A mention that names more people than this is a broadcast, which is not what @mention is for. */
export const MAX_MENTIONS = 20;

/**
 * The mentions a body may carry, validated against that body.
 *
 * What this checks, and why each is a rule rather than a shape:
 *
 * - **At most `MAX_MENTIONS`** — each mention is a notification row for someone.
 * - **Each range lies inside the body and starts at an `@`** — a range the
 *   body does not back would highlight arbitrary words as a person's name.
 * - **Ranges do not overlap** — one run of characters cannot be two people.
 *
 * Who may be mentioned (a live member, not the sender) needs the conversation
 * and is the use case's business, not this function's. Returned sorted by
 * `start`, so a reader renders left to right without sorting.
 */
export const createMentions = (
  body: string,
  raw: readonly Mention[],
): Result<readonly Mention[], AppError> => {
  if (raw.length > MAX_MENTIONS) return err(invalid(`a message may mention at most ${MAX_MENTIONS} people`));

  const sorted = [...raw].sort((a, b) => a.start - b.start);
  let previousEnd = 0;
  for (const mention of sorted) {
    if (!Number.isInteger(mention.start) || !Number.isInteger(mention.length) || mention.start < 0) {
      return err(invalid('a mention must have a whole-number start and length'));
    }
    // `@x` is the shortest token a person can pick.
    if (mention.length < 2 || mention.start + mention.length > body.length) {
      return err(invalid('a mention must lie inside the message'));
    }
    if (body[mention.start] !== '@') return err(invalid('a mention must start at an @'));
    if (mention.start < previousEnd) return err(invalid('mentions must not overlap'));
    previousEnd = mention.start + mention.length;
  }
  return ok(sorted);
};

/** The distinct people a message mentions, in order of first appearance. */
export const mentionedUserIds = (mentions: readonly Mention[] | undefined): readonly string[] => [
  ...new Set((mentions ?? []).map((mention) => mention.userId)),
];
