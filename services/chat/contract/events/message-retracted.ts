import type { MessageDto } from '@chat/contract/api/message.js';
import type { EventEnvelope } from './envelope.js';

/**
 * Published after a retraction is committed (FR-5.6 by the sender, FR-7.2 by
 * moderation; BUG-009). Before this existed a retraction reached other clients
 * only through `/sync` or a reload, so the words stayed on a recipient's screen
 * — the one change to a sent message where lateness is a harm.
 *
 * Its own event type, for the reason `MessageEdited` is (D-149): a retraction
 * changes a message that already exists, so `analytics` and `notification` must
 * not count or notify it as a new one. A consumer that does not know the type
 * ignores it — adding it to `ChatEvent` is additive.
 *
 * Self-sufficient (D-129): `message` is the exact `MessageDto` the HTTP route
 * returns — `retractedAt` set, `body` and `media` already withheld — so `realtime`
 * forwards it as an ordinary `message` frame and the client's merge replaces
 * what it holds under that id. Both `message` and `memberIds` are added by the
 * publisher's enricher; optional so a thin event still parses.
 */
export interface MessageRetractedEvent extends EventEnvelope {
  readonly type: 'MessageRetracted';
  readonly messageId: string;
  readonly conversationId: string;
  readonly seq: number;
  /** The user who retracted. Absent when moderation did (FR-7.2). */
  readonly retractedBy?: string;
  /** Why, when moderation retracted. Absent for a user's own retraction. */
  readonly reason?: string;
  readonly message?: MessageDto;
  /** Every current member of the conversation. */
  readonly memberIds?: readonly string[];
}
