import { unreadBadge } from '@web/modules/chat/model/unread';

export const APP_TITLE = 'ott-chat';

/**
 * D-190: what the browser tab says. Two things want to write `document.title` — the open
 * conversation (EVAL D12: `Name · ott-chat`) and the unread total (`(3) …`) — so the
 * composition is one pure function and the writer (`hooks/tabTitle.ts`) holds both inputs.
 *
 * `unread` is `totalUnread` (muted and archived left out, like the Chats badge); past 99 it
 * reads `99+`, like every other badge. 0 puts the title back exactly as it was.
 */
export function composeTabTitle(input: {
  readonly conversationTitle: string | null;
  readonly unread: number;
}): string {
  const base =
    input.conversationTitle === null || input.conversationTitle === ''
      ? APP_TITLE
      : `${input.conversationTitle} · ${APP_TITLE}`;
  const badge = unreadBadge(input.unread);
  return badge === null ? base : `(${badge}) ${base}`;
}
