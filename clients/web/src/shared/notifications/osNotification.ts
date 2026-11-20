import type { NotificationContent } from '@web/modules/chat/model/background-notify';

/**
 * D-190, layer 3: put one notification on the OS.
 *
 * `registration.showNotification` is the only form an installed PWA on iOS and Android
 * accepts (`new Notification` throws there), so it goes first; a desktop tab without a
 * worker falls back to `new Notification`. Every failure is swallowed: a notification is a
 * nicety, and nothing it does wrong may break a message arriving.
 */
const ICON = '/icon-192.png';
export const NOTIFICATION_WORKER_URL = '/sw.js';

/** Registers the worker whose only job is to handle a notification click. Idempotent; never throws. */
export async function registerNotificationWorker(): Promise<void> {
  try {
    if (!('serviceWorker' in navigator)) return;
    await navigator.serviceWorker.register(NOTIFICATION_WORKER_URL, { scope: '/' });
  } catch {
    // Not registrable (insecure origin, blocked): showOsNotification falls back.
  }
}

export async function showOsNotification(
  content: NotificationContent,
  conversationId: string,
  onOpen: (conversationId: string) => void,
): Promise<void> {
  try {
    const registration =
      'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    if (registration !== undefined && typeof registration.showNotification === 'function') {
      await registration.showNotification(content.title, {
        body: content.body,
        tag: content.tag,
        icon: ICON,
        data: { conversationId },
      });
      return;
    }
    const notification = new Notification(content.title, {
      body: content.body,
      tag: content.tag,
      icon: ICON,
      data: { conversationId },
    });
    notification.onclick = () => {
      window.focus();
      notification.close();
      onOpen(conversationId);
    };
  } catch {
    // Swallowed on purpose, see above.
  }
}
