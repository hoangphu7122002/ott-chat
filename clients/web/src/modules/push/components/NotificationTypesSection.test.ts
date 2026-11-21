// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@web/shared/i18n';

/**
 * Settings, "Notification types" (FR-8.7, D-193) at the level a person reaches it: the four type
 * switches and hide-content, each saved on the tap with only its own field, inert until the server has
 * answered, and the Android shortcut only inside the Android app. The hooks are replaced; the markup
 * and wiring are the real section.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mutate = vi.fn();
const openSettings = vi.fn<() => Promise<boolean>>();
let data:
  | { message: boolean; mention: boolean; social: boolean; reaction: boolean; hideContent: boolean }
  | undefined;
let queryError = false;
let saveError = false;
let native = false;

vi.mock('@web/modules/push/hooks/useNotificationPreferences', () => ({
  useNotificationPreferencesQuery: () => ({ data, isError: queryError }),
  useUpdateNotificationPreferences: () => ({ mutate, isError: saveError }),
}));
vi.mock('@web/modules/push/services/notificationChannels', () => ({
  openAndroidNotificationSettings: () => openSettings(),
}));
vi.mock('@web/shared/platform', () => ({ isNativeApp: () => native }));

const { NotificationTypesSection } = await import('./NotificationTypesSection');

let container: HTMLElement;
let root: Root;

const render = () => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      createElement(I18nProvider, { initialLocale: 'en', children: createElement(NotificationTypesSection) }),
    );
  });
};

beforeEach(() => {
  mutate.mockReset();
  openSettings.mockReset();
  data = { message: true, mention: true, social: true, reaction: false, hideContent: false };
  queryError = false;
  saveError = false;
  native = false;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const switchNamed = (name: string) => {
  const found = [...container.querySelectorAll('[role="switch"]')].find(
    (el) => document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.textContent === name,
  );
  if (!(found instanceof HTMLElement)) throw new Error(`no switch ${name}`);
  return found;
};

describe('NotificationTypesSection', () => {
  it('draws each type with the server’s state', () => {
    render();

    expect(switchNamed('Messages').getAttribute('aria-checked')).toBe('true');
    expect(switchNamed('Mentions').getAttribute('aria-checked')).toBe('true');
    expect(switchNamed('Friend requests and groups').getAttribute('aria-checked')).toBe('true');
    expect(switchNamed('Reactions').getAttribute('aria-checked')).toBe('false');
    expect(switchNamed('Hide message content').getAttribute('aria-checked')).toBe('false');
  });

  it('a tap saves only that field, flipped', () => {
    render();

    act(() => switchNamed('Reactions').click());
    act(() => switchNamed('Messages').click());
    act(() => switchNamed('Hide message content').click());

    expect(mutate.mock.calls).toEqual([[{ reaction: true }], [{ message: false }], [{ hideContent: true }]]);
  });

  it('is inert until the server has answered: nothing to flip, nothing sent', () => {
    data = undefined;
    render();

    const reactions = switchNamed('Reactions');
    expect(reactions.getAttribute('aria-disabled')).toBe('true');
    act(() => reactions.click());
    expect(mutate).not.toHaveBeenCalled();
  });

  it('says so when the settings could not be loaded or a save failed', () => {
    data = undefined;
    queryError = true;
    saveError = true;
    render();

    const alerts = [...container.querySelectorAll('[role="alert"]')].map((el) => el.textContent);
    expect(alerts).toHaveLength(2);
  });

  it('offers Android’s own notification settings only inside the Android app', async () => {
    render();
    expect(container.textContent).not.toContain('Android notification settings');
    act(() => root.unmount());
    container.remove();

    native = true;
    openSettings.mockResolvedValue(false);
    render();
    const open = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Open');
    expect(open).toBeDefined();
    await act(async () => open?.click());

    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Could not open Android settings');
  });
});
