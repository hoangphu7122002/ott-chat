import type { ChatMessage } from '@web/modules/chat/model/types';

export interface MessageFooterProps {
  readonly message: ChatMessage;
  readonly isMine: boolean;
}

/**
 * The row under a message: reactions, and how far the other side has read —
 * **release #7 owns this file**.
 *
 * It renders nothing today, and `MessageBubble` already mounts it. See
 * `MessageAttachment` for why both extension points exist before either
 * release needs them.
 *
 * `message.reactions` is already on `MessageDto` (the T0 seam). Read state is
 * *not* on the message and should not be: a read position is per conversation
 * and per member, one row that moves, not a field that would have to be
 * rewritten on every message in the pane each time someone scrolls (FR-9.2,
 * and the reason release #7's plan warns that read receipts are the first
 * feature where the client generates real write load).
 */
export function MessageFooter({ message }: MessageFooterProps) {
  if (message.status !== 'sent') return null;
  return null; // release #7
}
