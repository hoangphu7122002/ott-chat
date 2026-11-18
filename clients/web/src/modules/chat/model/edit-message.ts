import { EDIT_WINDOW_MS } from '@chat/contract/api/message';
import type { MessageDto } from '@chat/contract/api/message';
import type { ChatMessage, SentMessage } from './types';

/**
 * Whether this bubble offers "Edit" (FR-5.12). Only the sender, only a `text`
 * message the server has stored and nobody has retracted, and only while the
 * window — measured from sending, like the server's — is open. A `sending` copy
 * has no id to edit yet.
 *
 * `now` is a parameter so the rule is testable without a clock, and so every
 * bubble in one render agrees on what time it is. The server decides again
 * (403 once the window has passed, whatever this showed): this only decides
 * whether to draw the control, and a few seconds of difference between the two
 * clocks shows up as the server's refusal, not as a wrong edit.
 */
export function canEdit(
  message: ChatMessage,
  isMine: boolean,
  now: number,
  windowMs: number = EDIT_WINDOW_MS,
): message is SentMessage {
  if (!isMine || message.status !== 'sent') return false;
  if (message.kind !== 'text' || message.retractedAt !== undefined) return false;
  const sentAt = new Date(message.createdAt).getTime();
  return !Number.isNaN(sentAt) && now - sentAt <= windowMs;
}

/**
 * Whether the "(edited)" label shows: the message was changed, and still
 * stands. A retraction wins — the server drops `editedAt` with the body it
 * described, and this stays false for a client holding both.
 */
export const isEdited = (message: ChatMessage): boolean =>
  message.status === 'sent' && message.editedAt !== undefined && message.retractedAt === undefined;

/**
 * The text the edit composer opens with, and whether saving would change
 * anything. Saving identical text is a no-op on the server too; not offering it
 * keeps "(edited)" meaning the words changed.
 */
export function isUnchanged(original: string, draft: string): boolean {
  return draft.trim() === original.trim();
}

/**
 * The message as the client should now hold it, after the server answered an
 * edit: what it held, replaced by what the server said. Not a plain spread
 * because of one field — a server answer for an edit that **dropped** every
 * mention has no `mentions` key at all, and a spread would let the stale ones
 * survive and keep highlighting names the new text no longer has.
 */
export function applyEdit(held: SentMessage, edited: MessageDto): SentMessage {
  const { mentions: stale, ...rest } = held;
  void stale;
  return { ...rest, ...edited, status: 'sent' };
}
