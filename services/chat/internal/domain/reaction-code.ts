import { type AppError, type Result, invalid, ok, err } from '@ott/kernel';

/**
 * What a user attaches to a message (GLOSSARY.md "Reaction", FR-5.5).
 *
 * The **code** is what this wraps (`'heart'`), never the character (`❤️`):
 * rendering an emoji is a client decision, and one frozen into `chat.reactions`
 * cannot be counted by type later (FR-6.5).
 *
 * **This list is deliberately open** (D-105): `(message_id, user_id)` is the
 * table's primary key, not a `CHECK` on this column, so adding `care` is a
 * change to the `VALUES` below and a deploy — never a migration. Keep it a
 * plain array for exactly that reason: growing it must stay a one-line diff.
 */
export interface ReactionCode {
  readonly value: 'heart' | 'like' | 'laugh' | 'wow' | 'sad' | 'angry';
}

const VALUES = ['heart', 'like', 'laugh', 'wow', 'sad', 'angry'] as const;
type Value = (typeof VALUES)[number];

const isValue = (input: string): input is Value => (VALUES as readonly string[]).includes(input);

export const createReactionCode = (input: string): Result<ReactionCode, AppError> => {
  if (!isValue(input)) {
    return err(invalid(`reaction must be one of: ${VALUES.join(', ')}`));
  }
  return ok({ value: input });
};
