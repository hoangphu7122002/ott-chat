// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackgroundNotificationsRow } from '@web/modules/profile/components/BackgroundNotificationsRow';
import { I18nProvider } from '@web/shared/i18n';
import { BG_NOTIFY_STORAGE_KEY } from '@web/shared/notifications/permission';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The Settings toggle at the level a person reaches it: the four permission states, and the
 * rule that the browser is asked on the tap and never on mount.
 */
let host: HTMLElement;
let root: Root;
const requestPermission = vi.fn<() => Promise<string>>();

function setNotification(permission: string | null): void {
  if (permission === null) {
    delete (globalThis as { Notification?: unknown }).Notification;
    return;
  }
  const fake = { permission, requestPermission } as unknown as typeof Notification;
  (globalThis as { Notification?: unknown }).Notification = fake;
}

async function mount(): Promise<void> {
  await act(async () => {
    root.render(
      createElement(I18nProvider, null, createElement(BackgroundNotificationsRow, { className: 'row' })),
    );
  });
}

const switchEl = () => host.querySelector<HTMLButtonElement>('[role="switch"]')!;
const status = () => host.querySelector('[role="status"]')!.getAttribute('data-status');

beforeEach(() => {
  localStorage.clear();
  requestPermission.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  setNotification(null);
});

describe('BackgroundNotificationsRow (D-190)', () => {
  it('unsupported: off, disabled, says so', async () => {
    setNotification(null);
    await mount();
    expect(status()).toBe('unsupported');
    expect(switchEl().disabled).toBe(true);
    expect(switchEl().getAttribute('aria-checked')).toBe('false');
  });

  it('default: off and tappable, and mounting did not ask for permission', async () => {
    setNotification('default');
    await mount();
    expect(status()).toBe('default');
    expect(switchEl().disabled).toBe(false);
    expect(switchEl().getAttribute('aria-checked')).toBe('false');
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('default: the tap asks, and a yes turns it on and remembers it', async () => {
    setNotification('default');
    requestPermission.mockImplementation(() => {
      setNotification('granted');
      return Promise.resolve('granted');
    });
    await mount();
    await act(async () => {
      switchEl().click();
    });
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(status()).toBe('on');
    expect(switchEl().getAttribute('aria-checked')).toBe('true');
    expect(localStorage.getItem(BG_NOTIFY_STORAGE_KEY)).toBe('1');
  });

  it('default: a no leaves it off and nothing remembered', async () => {
    setNotification('default');
    requestPermission.mockImplementation(() => {
      setNotification('denied');
      return Promise.resolve('denied');
    });
    await mount();
    await act(async () => {
      switchEl().click();
    });
    expect(status()).toBe('denied');
    expect(switchEl().disabled).toBe(true);
    expect(localStorage.getItem(BG_NOTIFY_STORAGE_KEY)).toBeNull();
  });

  it('denied: inert, with the help text', async () => {
    setNotification('denied');
    await mount();
    expect(status()).toBe('denied');
    expect(switchEl().disabled).toBe(true);
    expect(host.querySelector('[role="status"]')!.textContent).toMatch(/browser/i);
  });

  it('granted: follows the remembered choice and toggles off without asking again', async () => {
    setNotification('granted');
    localStorage.setItem(BG_NOTIFY_STORAGE_KEY, '1');
    await mount();
    expect(status()).toBe('on');
    await act(async () => {
      switchEl().click();
    });
    expect(status()).toBe('off');
    expect(localStorage.getItem(BG_NOTIFY_STORAGE_KEY)).toBe('0');
    expect(requestPermission).not.toHaveBeenCalled();
  });
});
