/**
 * A conversation as it stands after a change to it — created, renamed, given a
 * new owner, deleted (D-130). Written by the `conversations_outbox` trigger, so
 * a new message (which also updates the conversation's summary columns) is not
 * one.
 *
 * Not part of `ChatEvent`: those are published inline by the use cases, this is
 * carried by `chat.outbox`. A snapshot, applied newest-wins by `occurredAt`.
 */
export interface ConversationChangedEvent {
  readonly type: 'ConversationChanged';
  readonly eventId: string;
  readonly occurredAt: string;
  readonly conversationId: string;
  readonly kind: 'direct' | 'group';
  readonly name: string | null;
  readonly ownerId: string | null;
  readonly createdAt: string;
  readonly deletedAt: string | null;
}
