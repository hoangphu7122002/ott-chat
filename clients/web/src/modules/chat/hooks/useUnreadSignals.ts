import { useEffect } from 'react';
import { applyAppBadge } from '@web/modules/chat/model/app-badge';
import { setTabUnread } from './tabTitle';

/**
 * D-190, layers 1 and 2: the tab title `(N) ott-chat` and the installed app's icon badge,
 * both driven by `unread` — the same `totalUnread` the Chats nav badge shows, so there is
 * no second source of truth. Mounted once, by the shell. Signing out unmounts the shell and
 * leaves both clear.
 */
export function useUnreadSignals(unread: number): void {
  useEffect(() => {
    setTabUnread(unread);
    applyAppBadge(unread);
  }, [unread]);

  useEffect(
    () => () => {
      setTabUnread(0);
      applyAppBadge(0);
    },
    [],
  );
}
