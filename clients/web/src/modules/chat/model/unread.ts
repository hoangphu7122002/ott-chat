import type { ConversationDto } from '@chat/contract/api/conversation';
import { isArchived, isMuted } from '@web/modules/chat/model/message-actions';

/**
 * BUG-018: total unread for the Chats nav icon. Same field the list rows show
 * (`unreadCount`), but muted conversations are left out — they keep an exact
 * count on their own row yet must not light the app-wide badge (FR-8.1).
 */
export function totalUnread(conversations: readonly ConversationDto[]): number {
  let total = 0;
  for (const conversation of conversations) {
    // FR-2.11: an archived conversation is out of the main list, so out of the badge too.
    if (isMuted(conversation) || isArchived(conversation)) continue;
    if (conversation.unreadCount > 0) total += conversation.unreadCount;
  }
  return total;
}

/** `null` for none; "99+" past 99, like the row badge and the Contacts badge. */
export function unreadBadge(count: number): string | null {
  if (!(count > 0)) return null;
  return count > 99 ? '99+' : String(count);
}
