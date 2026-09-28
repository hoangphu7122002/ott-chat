import type { ChatMessage, SentMessage } from './types';

/**
 * Whether this bubble offers "Retract" (FR-5.6, UC-09). Only the sender may
 * retract, only once, and only a message the server has stored — a `sending`
 * copy has no id to retract yet. The server enforces the same rule (403 for
 * anyone else); this only decides whether to draw the control.
 */
export function canRetract(message: ChatMessage, isMine: boolean): message is SentMessage {
  return isMine && message.status === 'sent' && message.retractedAt === undefined;
}
