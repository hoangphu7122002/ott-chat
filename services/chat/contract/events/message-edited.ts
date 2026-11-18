import type { MessageDto } from '@chat/contract/api/message.js';
import type { EventEnvelope } from './envelope.js';

/**
 * Published after the sender's edit of a message is committed (FR-5.12, D-149).
 *
 * A **different event from `MessageSent`**, on purpose. An edit is a change to
 * a message that already exists, and the consumers disagree about it:
 * `realtime` must tell every open client (so the text changes live), while
 * `analytics` (FR-6.3) and `notification` (FR-8.1) must **not** treat it as a
 * second message — a shared `MessageSent` would have every counter and every
 * recipient count it twice, and each consumer would need a flag to un-do the
 * publisher's choice. A consumer that does not know this type ignores it.
 *
 * Like `MessageSent` it is self-sufficient (D-129): `message` is the exact
 * `MessageDto` the HTTP route returns, and `memberIds` is who to tell. Both are
 * added by the publisher's enricher; optional so a thin event still parses.
 */
export interface MessageEditedEvent extends EventEnvelope {
  readonly type: 'MessageEdited';
  readonly messageId: string;
  readonly conversationId: string;
  /** The editor — always the original sender (FR-5.12). */
  readonly senderId: string;
  readonly message?: MessageDto;
  /** Every current member of the conversation, the sender included. */
  readonly memberIds?: readonly string[];
}
