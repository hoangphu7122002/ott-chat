import { useEffect } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { registerBeforeSignOut } from '@web/modules/auth';
import { openConversationFromMessage } from '@web/modules/chat/model/background-notify';
import { webPushController } from '@web/modules/push/services/webPushController';
import { useWebPushStore } from '@web/modules/push/stores/webPushStore';
import { useBackgroundNotifySetting } from '@web/shared/notifications';
import { isNativeApp } from '@web/shared/platform';

/**
 * Mounted once, in the signed-in shell (FR-8.6, D-191). Web only: the Android app has FCM and this
 * does nothing there.
 *
 * - on sign-in and every launch: `start()`: if this browser is subscribed, tell the server again, which
 *   also moves the device to whoever is signed in now;
 * - before sign-out, while the session still works: drop the subscription and retire the device, so
 *   the next person on this browser is not sent this person's messages;
 * - a tap on a push notification while the app is already open comes back from the worker as a
 *   message: open that conversation. When the tab-level notifications (D-190) are on, their hook
 *   already answers the same message, so this one stays out of its way.
 */
export function useWebPushRegistration(): void {
  const refresh = useWebPushStore((s) => s.refresh);
  const navigate = useNavigate();
  const tabLevel = useBackgroundNotifySetting();
  const answersWorkerMessages = tabLevel.active;

  useEffect(() => {
    if (isNativeApp()) return undefined;
    void webPushController.start().then(refresh);
    return registerBeforeSignOut(() => webPushController.detach());
  }, [refresh]);

  useEffect(() => {
    if (isNativeApp() || answersWorkerMessages || !('serviceWorker' in navigator)) return undefined;
    const onMessage = (event: MessageEvent) => {
      const conversationId = openConversationFromMessage(event.data);
      if (conversationId !== null) void navigate({ to: '/c/$conversationId', params: { conversationId } });
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onMessage);
    };
  }, [answersWorkerMessages, navigate]);
}
