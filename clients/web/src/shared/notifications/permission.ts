/**
 * D-190, layer 3: the OS-notification permission and the user's on/off choice.
 *
 * Two facts decide whether the app may notify, and neither alone is enough:
 * the browser's permission (the user can revoke it in browser settings at any time) and
 * this device's own switch (the user can turn the app's notifications off without
 * touching the browser). Pure functions here; `useBackgroundNotifySetting` reads the world.
 */
export type PermissionState = 'unsupported' | 'default' | 'granted' | 'denied';

export const BG_NOTIFY_STORAGE_KEY = 'ott.bgNotify';

interface NotificationLike {
  permission?: unknown;
}

/** Feature-detected: a browser with no Notification API (older iOS Safari tab) is `unsupported`. */
export function readPermission(scope: { Notification?: NotificationLike } = globalThis): PermissionState {
  const permission = scope.Notification?.permission;
  if (permission === 'granted' || permission === 'denied' || permission === 'default') return permission;
  return 'unsupported';
}

/** Notifications fire only with the browser's yes AND the device switch on. */
export function notificationsActive(permission: PermissionState, enabled: boolean): boolean {
  return permission === 'granted' && enabled;
}

export type SettingStatus = 'unsupported' | 'default' | 'denied' | 'on' | 'off';

export interface SettingRowState {
  /** What the switch shows. Never on without the browser's permission. */
  readonly checked: boolean;
  /** Denied and unsupported cannot be fixed from here: the switch is inert and the help text says where. */
  readonly disabled: boolean;
  readonly status: SettingStatus;
}

export function settingRowState(permission: PermissionState, enabled: boolean): SettingRowState {
  switch (permission) {
    case 'unsupported':
      return { checked: false, disabled: true, status: 'unsupported' };
    case 'denied':
      return { checked: false, disabled: true, status: 'denied' };
    case 'default':
      // Nothing was granted, so nothing is on; tapping the switch is what asks.
      return { checked: false, disabled: false, status: 'default' };
    case 'granted':
      return { checked: enabled, disabled: false, status: enabled ? 'on' : 'off' };
  }
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

/** Off until the user turns it on: asking is a gesture, never a default. */
export function loadEnabled(storage: StorageLike | null = defaultStorage()): boolean {
  try {
    return storage?.getItem(BG_NOTIFY_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveEnabled(enabled: boolean, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(BG_NOTIFY_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Private mode / blocked storage: the choice lasts until the page closes, which is acceptable.
  }
}
