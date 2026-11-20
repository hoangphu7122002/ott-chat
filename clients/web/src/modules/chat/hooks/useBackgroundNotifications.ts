import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { blocksQueryKey } from '@web/modules/people/hooks/usePeople';
import type { BlockedUserDto } from '@identity/contract/api/people';
import { useI18n } from '@web/shared/i18n';
import {
  registerNotificationWorker,
  showOsNotification,
  useBackgroundNotifySetting,
} from '@web/shared/notifications';
import { isNativeApp } from '@web/shared/platform';
import { useConversationsStore } from '@web/stores/conversationsStore';
import {
  conversationIdFromPath,
  createSeenIds,
  notificationContent,
  openConversationFromMessage,
  shouldNotify,
} from '@web/modules/chat/model/background-notify';
import { isMuted } from '@web/modules/chat/model/message-actions';
import { onPushedMessage } from './useChatSocket';

/**
 * No setting says "show message text in notifications" (D-190), so a notification carries
 * the sender and the neutral "New message", never the words: a lock screen is a public place.
 * The preview path is built and tested (`notificationContent`); a setting turns it on by
 * changing this one value.
 */
const SHOW_PREVIEW = false;

/**
 * D-190, layer 3: an OS notification for a live message while the app is in the background.
 *
 * Mounted once, by the shell. It listens to `onPushedMessage` (socket frames only — history,
 * sync and backfill never reach it), asks `shouldNotify` and, if yes, shows one. Does nothing
 * unless the user turned it on in Settings and the browser agreed, and nothing at all in the
 * native Android shell (its notifications are FCM's job, later).
 */
export function useBackgroundNotifications(myUserId: string | null): void {
  const setting = useBackgroundNotifySetting();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { t } = useI18n();

  // The listener below is registered once per (on/off) change; what it reads must be current.
  const latest = useRef({
    myUserId,
    openId: conversationIdFromPath(pathname),
    label: t('notify.newMessage'),
  });
  latest.current = { myUserId, openId: conversationIdFromPath(pathname), label: t('notify.newMessage') };
  const seen = useRef(createSeenIds());

  const enabled = setting.active && !isNativeApp();

  useEffect(() => {
    if (!enabled) return undefined;
    void registerNotificationWorker();

    const open = (conversationId: string) => {
      void navigate({ to: '/c/$conversationId', params: { conversationId } });
    };

    const stopPush = onPushedMessage((message) => {
      const { myUserId: me, openId, label } = latest.current;
      const conversation = useConversationsStore
        .getState()
        .conversations.find((row) => row.id === message.conversationId);
      const blocked = queryClient.getQueryData<readonly BlockedUserDto[]>(blocksQueryKey) ?? [];
      const notify = shouldNotify({
        source: 'live',
        message,
        myUserId: me,
        conversationMuted: conversation !== undefined && isMuted(conversation),
        blockedUserIds: new Set(blocked.map((entry) => entry.userId)),
        tabHidden: document.visibilityState === 'hidden',
        windowFocused: document.hasFocus(),
        openConversationId: openId,
        nowMs: Date.now(),
        alreadyNotified: seen.current.has(message.id),
      });
      if (!notify) return;
      seen.current.add(message.id);
      void showOsNotification(
        notificationContent(message, { showPreview: SHOW_PREVIEW, newMessageLabel: label }),
        message.conversationId,
        open,
      );
    });

    // A click on a notification the service worker showed comes back as a message.
    const onWorkerMessage = (event: MessageEvent) => {
      const conversationId = openConversationFromMessage(event.data);
      if (conversationId !== null) open(conversationId);
    };
    if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', onWorkerMessage);

    return () => {
      stopPush();
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onWorkerMessage);
      }
    };
  }, [enabled, navigate, queryClient]);
}
