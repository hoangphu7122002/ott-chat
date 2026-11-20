import { composeTabTitle } from '@web/modules/chat/model/tab-title';

/**
 * D-190, layer 1: the single writer of `document.title`.
 *
 * Two owners feed it — the open thread (`ConversationPage`) and the unread total (the
 * shell, `useUnreadSignals`) — and neither may write the title itself, or the last one to
 * run would erase the other. Module scope, like `activeSocket`: it mirrors one document.
 */
let conversationTitle: string | null = null;
let unread = 0;

function apply(): void {
  document.title = composeTabTitle({ conversationTitle, unread });
}

export function setTabConversationTitle(title: string | null): void {
  conversationTitle = title;
  apply();
}

export function setTabUnread(count: number): void {
  unread = count;
  apply();
}
