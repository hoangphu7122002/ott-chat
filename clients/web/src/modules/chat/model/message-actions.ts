import type { MessageDto } from '@chat/contract/api/message';
import type { ConversationDto } from '@chat/contract/api/conversation';
import type { ChatMessage, SentMessage } from './types';

/**
 * Which actions a message offers, and the small rules around pinning
 * (D-144). Pure, like the rest of `model/`: the components draw what this
 * decides, and the server enforces the same rules (403/404/409) regardless.
 */

/** A message the server has stored, still standing, and not a group-change line. */
const isActionable = (message: ChatMessage): message is SentMessage =>
  message.status === 'sent' && message.retractedAt === undefined && message.kind !== 'system';

/** Copy needs text to copy: a text message with a body. A photo has none. */
export function canCopyText(message: ChatMessage): message is SentMessage {
  return isActionable(message) && message.kind === 'text' && message.body.length > 0;
}

/**
 * Forward: any standing message, text or attachment. Not a retraction, not a system line, and
 * not a poll: the server cannot copy one (FR-5.17), so the action is not offered.
 */
export function canForward(message: ChatMessage): message is SentMessage {
  return isActionable(message) && message.kind !== 'poll';
}

/** Pin: any standing message, a poll included. */
export function canPin(message: ChatMessage): message is SentMessage {
  return isActionable(message);
}

/**
 * What the pinned-message bar says under its title: the text itself, or what
 * an attachment is — the same three words the list row uses, in the reader's
 * language through the catalogue keys returned here.
 */
export type PinPreview =
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'image' | 'video' | 'document';
      readonly key: 'pin.kind.image' | 'pin.kind.video' | 'pin.kind.document';
    }
  | {
      /** FR-5.14: a voice message. The length is the sender's own count, when the message carries it. */
      readonly kind: 'audio';
      readonly key: 'pin.kind.audio';
      readonly durationMs?: number;
    }
  | {
      /** FR-5.17: a poll — `text` is its question. */
      readonly kind: 'poll';
      readonly key: 'pin.kind.poll';
      readonly text: string;
    };

export function pinPreview(message: MessageDto): PinPreview {
  switch (message.kind) {
    case 'image':
      return { kind: 'image', key: 'pin.kind.image' };
    case 'video':
      return { kind: 'video', key: 'pin.kind.video' };
    case 'document':
      return { kind: 'document', key: 'pin.kind.document' };
    case 'audio':
      return message.media?.durationMs === undefined
        ? { kind: 'audio', key: 'pin.kind.audio' }
        : { kind: 'audio', key: 'pin.kind.audio', durationMs: message.media.durationMs };
    case 'poll':
      return { kind: 'poll', key: 'pin.kind.poll', text: message.body.replace(/\s+/g, ' ').trim() };
    default:
      // Whitespace collapsed: the bar is one line, and a pasted paragraph must not make it tall.
      return { kind: 'text', text: message.body.replace(/\s+/g, ' ').trim() };
  }
}

/**
 * The id of the newest pin or unpin line in a thread, `''` when there is none.
 *
 * This is the whole live-update mechanism for the pinned bar: pin changes are
 * system messages (D-121), so they reach every client through the socket,
 * `/sync` and history like any message — and a *different* id here is the cue
 * to read the pin again. Nothing else needs to travel.
 */
export function pinSignal(messages: readonly ChatMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.status !== 'sent' || message.kind !== 'system') continue;
    const type = message.system?.type;
    if (type === 'message_pinned' || type === 'message_unpinned') return message.id;
  }
  return '';
}

/**
 * The pin to show: the fetched one — unless the thread this client holds already
 * knows better. A retraction or an edit arrives as an update to the *message*
 * (socket or sync), not as a pin change, so without this the bar would keep
 * quoting words their sender withdrew, or the text from before they edited it,
 * until the next reload. So: gone if the live copy is retracted, and the live
 * copy itself (its current body, its `editedAt`) when the thread holds one.
 */
export function visiblePin(pinned: MessageDto | null, messages: readonly ChatMessage[]): MessageDto | null {
  if (pinned === null) return null;
  if (pinned.retractedAt !== undefined) return null;
  const live = messages.find(
    (message): message is SentMessage => message.status === 'sent' && message.id === pinned.id,
  );
  if (live === undefined) return pinned;
  return live.retractedAt === undefined ? live : null;
}

/** Everything a forward picker may offer: every conversation but the one the message is in. */
export function forwardTargets(
  conversations: readonly ConversationDto[],
  sourceConversationId: string,
): readonly ConversationDto[] {
  return conversations.filter((conversation) => conversation.id !== sourceConversationId);
}

/** Whether a conversation row is pinned / muted by the caller. */
export const isPinned = (conversation: ConversationDto): boolean => conversation.pinnedAt !== undefined;
export const isMuted = (conversation: ConversationDto): boolean => conversation.mutedAt !== undefined;
/** FR-2.11 — archived by the caller and nothing said since (the server clears it on a new message). */
export const isArchived = (conversation: ConversationDto): boolean => conversation.archivedAt !== undefined;
/** FR-2.11 — marked unread by hand; opening the conversation clears it. */
export const isMarkedUnread = (conversation: ConversationDto): boolean =>
  conversation.markedUnreadAt !== undefined;

/** The list's two sections, each in the order the server sent (FR-2.11). */
export function splitArchived(conversations: readonly ConversationDto[]): {
  readonly main: readonly ConversationDto[];
  readonly archived: readonly ConversationDto[];
} {
  return {
    main: conversations.filter((c) => !isArchived(c)),
    archived: conversations.filter(isArchived),
  };
}

/**
 * What unread count the list should *emphasise*. A muted conversation still has
 * an exact count (FR-8.1) and still shows it, just quietly — this decides only
 * whether the badge takes the loud style.
 */
export const badgeIsLoud = (conversation: ConversationDto): boolean =>
  conversation.unreadCount > 0 && !isMuted(conversation);
