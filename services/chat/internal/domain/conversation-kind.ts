import { type AppError, type Result, invalid, ok, err } from '@ott/kernel';

/**
 * Either **direct** or a **group** — never both, and a conversation never
 * changes kind (GLOSSARY.md "Conversation").
 */
export interface ConversationKind {
  readonly value: 'direct' | 'group';
}

const VALUES = ['direct', 'group'] as const;
type Value = (typeof VALUES)[number];

const isValue = (input: string): input is Value => (VALUES as readonly string[]).includes(input);

export const createConversationKind = (input: string): Result<ConversationKind, AppError> => {
  if (!isValue(input)) {
    return err(invalid(`conversation kind must be one of: ${VALUES.join(', ')}`));
  }
  return ok({ value: input });
};
