import { type AppError, type Result, invalid, ok, err } from '@ott/kernel';

/**
 * A message has exactly one content type (GLOSSARY.md "Content type"). A
 * reaction is not a content type — it attaches to a message, never sent as one.
 *
 * `poll` (FR-5.17, D-179) is sendable but carries no media: its `body` is the question and
 * its options live in `Message.poll`.
 *
 * `system` (D-121) is a kind a message can **have** but no one can **send**:
 * the server writes it when a group changes. It is in the value union so a
 * stored one reads back, and out of `SENDABLE` so `createMessageKind` — the
 * parser for what a client asks to send — refuses it.
 */
export interface MessageKind {
  readonly value: 'text' | 'image' | 'video' | 'document' | 'audio' | 'poll' | 'system';
}

const SENDABLE = ['text', 'image', 'video', 'document', 'audio', 'poll'] as const;
type Sendable = (typeof SENDABLE)[number];

const isSendable = (input: string): input is Sendable => (SENDABLE as readonly string[]).includes(input);

/** The kind of every group change message (D-121). */
export const SYSTEM_KIND: MessageKind = { value: 'system' };

export const isSystemKind = (kind: MessageKind): boolean => kind.value === 'system';

export const createMessageKind = (input: string): Result<MessageKind, AppError> => {
  if (input === 'system') return err(invalid('a system message is written by the server and cannot be sent'));
  if (!isSendable(input)) {
    return err(invalid(`message kind must be one of: ${SENDABLE.join(', ')}`));
  }
  return ok({ value: input });
};
