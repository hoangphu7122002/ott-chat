import { useCallback, useSyncExternalStore } from 'react';
import { loadEnabled, notificationsActive, readPermission, saveEnabled } from './permission';
import type { PermissionState } from './permission';
import { registerNotificationWorker } from './osNotification';

/**
 * D-190: the device's notification setting as one value every screen reads.
 *
 * The Settings row and the shell's notifier must agree the moment the switch moves, in the
 * same tab, so the on/off choice is a module-level external store (localStorage underneath,
 * so a second tab hears it through the `storage` event). The browser's permission is read
 * live — it can change under us in browser settings — and re-read on focus / visibility.
 */
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('focus', listener);
  window.addEventListener('storage', listener);
  document.addEventListener('visibilitychange', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('focus', listener);
    window.removeEventListener('storage', listener);
    document.removeEventListener('visibilitychange', listener);
  };
}

// A primitive snapshot, so useSyncExternalStore sees "no change" when nothing changed.
const snapshot = (): string => `${readPermission()}|${loadEnabled() ? '1' : '0'}`;
const serverSnapshot = (): string => 'unsupported|0';

/** Asks the browser, in whichever form it supports (promise, or the older callback). */
function requestPermission(): Promise<PermissionState> {
  return new Promise((resolve) => {
    try {
      const done = () => {
        resolve(readPermission());
      };
      const result = Notification.requestPermission(done) as Promise<unknown> | undefined;
      if (result !== undefined && typeof result.then === 'function') void result.then(done, done);
    } catch {
      resolve(readPermission());
    }
  });
}

export interface BackgroundNotifySetting {
  readonly permission: PermissionState;
  readonly enabled: boolean;
  /** Permission granted and switch on: the notifier may fire. */
  readonly active: boolean;
  /** Only ever called from a tap: it is the one place the browser is asked for permission. */
  toggle(): Promise<void>;
}

export function useBackgroundNotifySetting(): BackgroundNotifySetting {
  const value = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const [permissionRaw, enabledRaw] = value.split('|');
  const permission = permissionRaw as PermissionState;
  const enabled = enabledRaw === '1';

  const toggle = useCallback(async () => {
    const current = readPermission();
    if (current === 'unsupported' || current === 'denied') return;
    if (current === 'granted' && loadEnabled()) {
      saveEnabled(false);
      emit();
      return;
    }
    const next = current === 'granted' ? current : await requestPermission();
    if (next === 'granted') {
      saveEnabled(true);
      void registerNotificationWorker();
    }
    emit();
  }, []);

  return { permission, enabled, active: notificationsActive(permission, enabled), toggle };
}
