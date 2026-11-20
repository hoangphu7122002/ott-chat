import { isNativeApp } from '@web/shared/platform';
import { registerNotificationWorker } from '@web/shared/notifications';
import { urlBase64ToUint8Array } from '@web/modules/push/model/webPush';
import type { SubscriptionLike, WebPushEnv } from '@web/modules/push/model/webPush';

/**
 * The browser side of Web Push (FR-8.6, D-191): everything that needs `window`, `navigator` or the
 * service worker, behind one interface so the controller and its tests never touch them. Nothing in
 * here decides anything: what to offer and when is `model/webPush.ts`.
 *
 * The worker is the one `public/sw.js` the tab-level notifications already register (D-190): same
 * URL, same scope, same registration, so there is never a second worker to keep in step.
 */
export interface PushBrowser {
  env(): WebPushEnv;
  userAgent(): string;
  /** Opens the browser's permission prompt. **Call it first thing in the tap handler** (iOS needs the gesture). */
  requestPermission(): Promise<NotificationPermission>;
  /** This browser's push subscription, or `null` when it has none (or cannot have one). Never subscribes. */
  currentSubscription(): Promise<SubscriptionLike | null>;
  /** Registers the worker if needed, then returns the existing subscription or makes one against `vapidPublicKey`. */
  subscribe(vapidPublicKey: string): Promise<SubscriptionLike>;
  /** Drops this browser's subscription; the endpoint it had, or `null` if there was none. */
  unsubscribe(): Promise<string | null>;
}

function isStandalone(): boolean {
  try {
    return (
      (navigator as Navigator & { standalone?: boolean }).standalone === true ||
      window.matchMedia('(display-mode: standalone)').matches
    );
  } catch {
    return false;
  }
}

/** The active registration, without waiting forever when no worker is registered (`ready` never resolves then). */
async function existingRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}

export const browserPush: PushBrowser = {
  env() {
    const hasNotification = 'Notification' in window;
    return {
      native: isNativeApp(),
      userAgent: navigator.userAgent,
      maxTouchPoints: navigator.maxTouchPoints,
      standalone: isStandalone(),
      hasServiceWorker: 'serviceWorker' in navigator,
      hasPushManager: 'PushManager' in window,
      hasNotification,
      permission: hasNotification ? Notification.permission : undefined,
    };
  },

  userAgent: () => navigator.userAgent,

  requestPermission: () => Notification.requestPermission(),

  async currentSubscription() {
    const registration = await existingRegistration();
    return registration === null ? null : registration.pushManager.getSubscription();
  },

  async subscribe(vapidPublicKey) {
    await registerNotificationWorker();
    const registration = await navigator.serviceWorker.ready;
    const existing = await registration.pushManager.getSubscription();
    if (existing !== null) return existing;
    return registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    });
  },

  async unsubscribe() {
    const registration = await existingRegistration();
    const subscription = registration === null ? null : await registration.pushManager.getSubscription();
    if (subscription === null) return null;
    const endpoint = subscription.endpoint;
    await subscription.unsubscribe();
    return endpoint;
  },
};
