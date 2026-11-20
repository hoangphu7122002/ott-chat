import { lazyListener } from './appPlugin';
import { safeConversationPath } from './deepLink';
import { isNativeApp } from './isNativeApp';

/**
 * D-189: the slice of `@capacitor/push-notifications` the app uses, Android only. The plugin is
 * `import()`ed, so a web or PWA bundle never loads a native bridge (the same rule as `appPlugin.ts`),
 * and wrapped in a plain object so a promise never resolves with the plugin's Proxy, which answers
 * `then` and breaks the `await` ("not implemented on android").
 *
 * **Not `@capacitor-firebase/messaging`**: the two plugins both register a FirebaseMessagingService and
 * a token listener; running both makes one of them lose every message. `@capacitor/push-notifications`
 * is the one, and it talks to FCM directly: no service worker (an Android WebView has none).
 */

/** What the person has told Android about showing us notifications. `prompt`: not asked, or asked once and not refused for good. */
export type OsPermission = 'granted' | 'denied' | 'prompt';

export interface PushPluginLike {
  checkPermissions(): Promise<OsPermission>;
  /** Shows Android 13+'s prompt when it can; resolves with where that left things. */
  requestPermissions(): Promise<OsPermission>;
  /** Asks FCM for this install's token; it arrives through `addRegistrationListener`, now and again whenever FCM rotates it. */
  register(): Promise<void>;
  unregister(): Promise<void>;
  addRegistrationListener(handler: (token: string) => void): Promise<{ remove(): Promise<void> }>;
  addRegistrationErrorListener(handler: (message: string) => void): Promise<{ remove(): Promise<void> }>;
  /** A tap on a notification, with the `data` the server sent. Also the tap that launched a closed app. */
  addTapListener(handler: (data: Record<string, unknown>) => void): Promise<{ remove(): Promise<void> }>;
}

const toPermission = (state: string): OsPermission =>
  state === 'granted' ? 'granted' : state === 'denied' ? 'denied' : 'prompt';

export async function loadPushPlugin(): Promise<PushPluginLike> {
  const { PushNotifications } = await import('@capacitor/push-notifications');
  return {
    checkPermissions: async () => toPermission((await PushNotifications.checkPermissions()).receive),
    requestPermissions: async () => toPermission((await PushNotifications.requestPermissions()).receive),
    register: () => PushNotifications.register(),
    unregister: () => PushNotifications.unregister(),
    addRegistrationListener: (handler) =>
      PushNotifications.addListener('registration', (token) => handler(token.value)),
    addRegistrationErrorListener: (handler) =>
      PushNotifications.addListener('registrationError', (error) => handler(error.error)),
    addTapListener: (handler) =>
      PushNotifications.addListener('pushNotificationActionPerformed', (action) =>
        handler((action.notification.data ?? {}) as Record<string, unknown>),
      ),
  };
}

/**
 * Where a tapped notification should land: the conversation its payload names, as an in-app path,
 * or `null` for anything else (a call ring, a payload from a future server, a crafted one).
 */
export function parsePushTapPath(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null;
  const record = data as Record<string, unknown>;
  if (record['type'] !== 'message') return null;
  return safeConversationPath(record['conversationId']);
}

export interface PushTapDeps {
  isNative?: () => boolean;
  loadPush?: () => Promise<PushPluginLike>;
}

/**
 * Calls `handler` with the in-app path of every notification the person taps, including the one that
 * cold-started the app (the plugin holds it until a listener exists). Returns the unsubscribe.
 * A no-op on the web.
 *
 * Foreground suppression needs no code here: while the app is in the foreground Android does not
 * show an FCM notification, and the plugin only reports it as "received" (which nothing listens to,
 * because the open socket already delivered the message).
 */
export function onPushTap(handler: (path: string) => void, deps: PushTapDeps = {}): () => void {
  const isNative = deps.isNative ?? isNativeApp;
  const loadPush = deps.loadPush ?? loadPushPlugin;
  if (!isNative()) return () => undefined;
  return lazyListener(async () => {
    const push = await loadPush();
    return push.addTapListener((data) => {
      const path = parsePushTapPath(data);
      if (path !== null) handler(path);
    });
  });
}
