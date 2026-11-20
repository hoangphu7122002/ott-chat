import { err, forbidden, invalid, notFound, type AppError, type Clock, type Result } from '@ott/kernel';
import { isDeleted as isConversationDeleted } from '@chat/domain/conversation.js';
import { checkEditWindow } from '@chat/domain/edit-window.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import type { Mention } from '@chat/domain/mention.js';
import { isDeleted, isRetracted, type Message } from '@chat/domain/message.js';
import { isSystemKind } from '@chat/domain/message-kind.js';
import { EDIT_WINDOW_MS } from '@chat/contract/api/message.js';
import { publishMessageEdited } from './publish-message-sent.js';
import { resolveMentions } from './resolve-mentions.js';
import type {
  ContentPolicy,
  ConversationRepository,
  EventPublisher,
  MembershipRepository,
  MessageRepository,
  BannedTermSource,
} from './ports.js';
import { findPolicyViolation } from './find-banned-term.js';

export interface EditMessageInput {
  readonly conversationId: string;
  readonly messageId: string;
  readonly editorId: string;
  /** The whole new text, not trimmed here: mention ranges index into exactly this string. */
  readonly body: string;
  /** The whole new mention list; omitted or empty clears them. */
  readonly mentions?: readonly Mention[];
}

const sameMentions = (a: readonly Mention[] = [], b: readonly Mention[] = []): boolean =>
  a.length === b.length &&
  a.every((m, i) => m.userId === b[i]?.userId && m.start === b[i]?.start && m.length === b[i]?.length);

/**
 * FR-5.12 — the sender changes the text of a message they sent.
 *
 * What the rules are, and where each comes from:
 *
 * 1. **Only the sender** — not the group owner, not an admin, the same stance
 *    as retraction (FR-5.6): moderation reaches past it by retracting, never by
 *    putting words in someone's mouth.
 * 2. **Only a `text` message** that is live and not retracted. A photo has no
 *    text to change; a retraction wins over an edit, and the store's own WHERE
 *    guarantees it even when the two race.
 * 3. **Only within the window** (`editWindowMs`, default `EDIT_WINDOW_MS`),
 *    measured from sending (`domain/edit-window.ts`).
 * 4. **The new text is held to the same content policy as a send** (D-116 tier
 *    1). Without this an edit is a way round the banned-term check: send
 *    something harmless, then change it.
 * 5. **Still a member.** Someone removed from the group (FR-2.4) can no longer
 *    change what they said there.
 * 6. **The same mention rules as a send** (`resolveMentions`).
 *
 * Saving the same text and mentions again is a no-op: nothing is written, no
 * `editedAt`, no event — so an "(edited)" label always means the words changed.
 *
 * The write keeps `id` and `seq`: an edit is a *change* to a message, never a
 * new one. It is published as `MessageEdited`, a different event from
 * `MessageSent`, so analytics and notification do not count it twice
 * (`contract/events/message-edited.ts`). Publishing is best-effort and awaited,
 * exactly as in `sendMessage`: the edit is committed before it runs, and an
 * offline client converges through `/sync` regardless (`changed_seq`, FR-9.3).
 */
export const editMessage = async (
  ports: {
    conversations: ConversationRepository;
    memberships: MembershipRepository;
    messages: MessageRepository;
    events?: EventPublisher | undefined;
    policy?: ContentPolicy | undefined;
    /** D-187 — the admin's terms, checked after the built-in `policy`. Absent: not checked. A failed read lets the edit through. */
    bannedTerms?: BannedTermSource | undefined;
    clock: Clock;
    editWindowMs?: number | undefined;
  },
  input: EditMessageInput,
): Promise<Result<Message, AppError>> => {
  const conversation = await ports.conversations.findById(input.conversationId);
  if (!conversation.ok) return conversation;
  if (isConversationDeleted(conversation.value)) return err(notFound('conversation'));

  const membership = await ports.memberships.find(input.conversationId, input.editorId);
  if (!membership.ok) return membership;
  if (membership.value === null || isMembershipDeleted(membership.value)) {
    return err(forbidden('not a member of this conversation'));
  }

  const found = await ports.messages.findById(input.messageId);
  if (!found.ok) return found;
  const message = found.value;
  if (isDeleted(message)) return err(notFound('message'));
  // `:id` and `:messageId` are independent path parameters (see `retractMessage`).
  if (message.conversationId !== input.conversationId) return err(notFound('message'));
  // Pre-join content is invisible to this member (FR-2.3), so it is "not found", not "not yours".
  if (message.seq <= membership.value.joinedAtSeq) return err(notFound('message'));

  if (isSystemKind(message.kind)) return err(invalid('a system message cannot be edited'));
  if (message.senderId !== input.editorId) return err(forbidden('only the sender may edit a message'));
  if (message.kind.value !== 'text') return err(invalid('only a text message can be edited'));
  if (isRetracted(message)) return err(invalid('a retracted message cannot be edited'));

  const withinWindow = checkEditWindow(
    message.createdAt,
    ports.clock.now(),
    ports.editWindowMs ?? EDIT_WINDOW_MS,
  );
  if (!withinWindow.ok) return withinWindow;

  if (input.body.trim().length === 0) {
    return err(invalid('a message cannot be edited to nothing — retract it instead'));
  }

  const violation = await findPolicyViolation(ports, [input.body]);
  if (violation !== null) {
    return err(forbidden(`this message was not saved: it contains a banned term — "${violation}"`));
  }

  const mentions = await resolveMentions(ports, {
    conversation: conversation.value,
    kind: message.kind.value,
    senderId: input.editorId,
    body: input.body,
    mentions: input.mentions,
  });
  if (!mentions.ok) return mentions;

  if (message.body === input.body && sameMentions(message.mentions, mentions.value)) return found;

  const edited = await ports.messages.edit(message.id, input.body, mentions.value, ports.clock.now());
  if (!edited.ok) return edited;
  // The store answers the row as it stands when its WHERE matched nothing — a
  // retraction that landed after our read. Not an edit, so nothing to announce.
  if (isRetracted(edited.value)) return err(invalid('a retracted message cannot be edited'));

  await publishMessageEdited(ports.events, ports.clock, edited.value);

  return edited;
};
