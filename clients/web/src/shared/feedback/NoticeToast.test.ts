// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@web/shared/i18n';
import { NOTICE_TOAST_MS, useNoticeToast } from './NoticeToast';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;
let notify: (message: string) => void = () => undefined;

function Host() {
  const toast = useNoticeToast();
  notify = toast.notify;
  return toast.toastNode;
}

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(I18nProvider, { initialLocale: 'en', children: createElement(Host) }));
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

const toast = () => container.querySelector('[data-testid="notice-toast"]');

describe('useNoticeToast', () => {
  it('has its live region mounted before anything is announced', () => {
    expect(container.querySelector('[role="status"]')).not.toBeNull();
    expect(toast()).toBeNull();
  });

  it('shows the message, with no action button other than dismiss, and goes away on its own', () => {
    act(() => notify('Too many requests, slow down'));
    expect(toast()?.textContent).toContain('Too many requests, slow down');
    expect([...container.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual([
      'Dismiss',
    ]);

    act(() => void vi.advanceTimersByTime(NOTICE_TOAST_MS));
    expect(toast()).toBeNull();
  });

  it('a second notice restarts the timer instead of stacking', () => {
    act(() => notify('first'));
    act(() => void vi.advanceTimersByTime(NOTICE_TOAST_MS - 100));
    act(() => notify('second'));
    act(() => void vi.advanceTimersByTime(200));
    expect(container.querySelectorAll('[data-testid="notice-toast"]')).toHaveLength(1);
    expect(toast()?.textContent).toContain('second');
  });

  it('dismiss closes it', () => {
    act(() => notify('x'));
    act(() => container.querySelector('button')?.click());
    expect(toast()).toBeNull();
  });
});
