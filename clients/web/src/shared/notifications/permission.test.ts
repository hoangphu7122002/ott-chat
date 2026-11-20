import { describe, expect, it } from 'vitest';
import {
  BG_NOTIFY_STORAGE_KEY,
  loadEnabled,
  notificationsActive,
  readPermission,
  saveEnabled,
  settingRowState,
} from '@web/shared/notifications/permission';

describe('readPermission', () => {
  it('is unsupported without the API', () => {
    expect(readPermission({})).toBe('unsupported');
  });
  it('passes the three browser states through', () => {
    expect(readPermission({ Notification: { permission: 'default' } })).toBe('default');
    expect(readPermission({ Notification: { permission: 'granted' } })).toBe('granted');
    expect(readPermission({ Notification: { permission: 'denied' } })).toBe('denied');
  });
  it('treats an unknown value as unsupported', () => {
    expect(readPermission({ Notification: { permission: 'weird' } })).toBe('unsupported');
  });
});

describe('settingRowState (the Settings toggle)', () => {
  it('default: off but tappable, since the tap is what asks', () => {
    expect(settingRowState('default', true)).toEqual({ checked: false, disabled: false, status: 'default' });
  });
  it('granted: follows the device switch', () => {
    expect(settingRowState('granted', true)).toEqual({ checked: true, disabled: false, status: 'on' });
    expect(settingRowState('granted', false)).toEqual({ checked: false, disabled: false, status: 'off' });
  });
  it('denied: off and inert, with its own status for the help text', () => {
    expect(settingRowState('denied', true)).toEqual({ checked: false, disabled: true, status: 'denied' });
  });
  it('unsupported: off and inert', () => {
    expect(settingRowState('unsupported', true)).toEqual({
      checked: false,
      disabled: true,
      status: 'unsupported',
    });
  });
});

describe('notificationsActive', () => {
  it('needs both the permission and the switch', () => {
    expect(notificationsActive('granted', true)).toBe(true);
    expect(notificationsActive('granted', false)).toBe(false);
    expect(notificationsActive('default', true)).toBe(false);
    expect(notificationsActive('denied', true)).toBe(false);
  });
});

describe('the remembered choice', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
  };

  it('is off by default and remembers what was saved', () => {
    const storage = memory();
    expect(loadEnabled(storage)).toBe(false);
    saveEnabled(true, storage);
    expect(storage.getItem(BG_NOTIFY_STORAGE_KEY)).toBe('1');
    expect(loadEnabled(storage)).toBe(true);
    saveEnabled(false, storage);
    expect(loadEnabled(storage)).toBe(false);
  });

  it('survives storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadEnabled(broken)).toBe(false);
    expect(() => {
      saveEnabled(true, broken);
    }).not.toThrow();
    expect(loadEnabled(null)).toBe(false);
  });
});
