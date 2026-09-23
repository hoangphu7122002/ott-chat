import { type AppError, type Result, invalid, ok, err } from '@ott/kernel';

/**
 * A message has exactly one content type (GLOSSARY.md "Content type"). A
 * reaction is not a content type — it attaches to a message, never sent as one.
 */
export interface MessageKind {
  readonly value: 'text' | 'image' | 'video' | 'document';
}

const VALUES = ['text', 'image', 'video', 'document'] as const;
type Value = (typeof VALUES)[number];

const isValue = (input: string): input is Value => (VALUES as readonly string[]).includes(input);

export const createMessageKind = (input: string): Result<MessageKind, AppError> => {
  if (!isValue(input)) {
    return err(invalid(`message kind must be one of: ${VALUES.join(', ')}`));
  }
  return ok({ value: input });
};
