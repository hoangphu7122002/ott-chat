import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';

/**
 * A notification is exactly one of these. `change-database`: a value list
 * that grows belongs here, not as a `CHECK` in the migration — same pattern
 * as `services/chat/internal/domain/message-kind.ts`.
 */
export interface NotificationType {
  readonly value: 'message' | 'reaction';
}

const VALUES = ['message', 'reaction'] as const;
type Value = (typeof VALUES)[number];

const isValue = (input: string): input is Value => (VALUES as readonly string[]).includes(input);

export const createNotificationType = (input: string): Result<NotificationType, AppError> => {
  if (!isValue(input)) {
    return err(invalid(`notification type must be one of: ${VALUES.join(', ')}`));
  }
  return ok({ value: input });
};

/**
 * The two values this service ever writes. Referenced by name at every call
 * site that constructs a row — never a bare `'message'`/`'reaction'` string
 * literal — so a typo is a compile error, not a silent bad row.
 */
export const NotificationType = {
  Message: { value: 'message' } satisfies NotificationType,
  Reaction: { value: 'reaction' } satisfies NotificationType,
} as const;
