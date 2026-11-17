// @vitest-environment happy-dom
import { createElement, act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@web/shared/i18n';
import { ConfirmDialog } from './ConfirmDialog';
import type { ConfirmDialogProps } from './ConfirmDialog';

/**
 * Component behaviour a pure function cannot express (testing-frontend: "only
 * behaviour a user can reach"): the dialog names its object, starts on Cancel,
 * hands focus back, and cannot be confirmed twice.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = (props: Partial<ConfirmDialogProps> = {}) =>
  act(() => {
    root.render(
      createElement(I18nProvider, {
        initialLocale: 'vi',
        children: createElement(ConfirmDialog, {
          title: 'Chặn Huy?',
          body: 'Hai bạn sẽ không còn là bạn bè.',
          confirmLabel: 'Chặn Huy',
          cancelLabel: 'Hủy',
          onConfirm: () => undefined,
          onCancel: () => undefined,
          ...props,
        }),
      }),
    );
  });

const buttons = () => [...container.querySelectorAll('button')];
const byText = (text: string) => buttons().find((button) => button.textContent === text);

describe('ConfirmDialog', () => {
  it('is an alert dialog named by its title and described by its body', () => {
    render();
    const dialog = container.querySelector('dialog');
    expect(dialog?.getAttribute('role')).toBe('alertdialog');
    const title = document.getElementById(dialog?.getAttribute('aria-labelledby') ?? '');
    const body = document.getElementById(dialog?.getAttribute('aria-describedby') ?? '');
    expect(title?.textContent).toBe('Chặn Huy?');
    expect(body?.textContent).toBe('Hai bạn sẽ không còn là bạn bè.');
  });

  it('labels the confirm button with the verb and the object, never "OK"', () => {
    render();
    expect(byText('Chặn Huy')).toBeDefined();
    expect(byText('OK')).toBeUndefined();
  });

  it('puts focus on Cancel, the least destructive control', () => {
    render();
    expect(document.activeElement).toBe(byText('Hủy'));
  });

  it('returns focus to the control that opened it', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    render();
    expect(document.activeElement).not.toBe(opener);
    act(() => root.render(null));
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('confirms once: a second click while pending is ignored and the button stays focusable', () => {
    const onConfirm = vi.fn();
    render({ onConfirm });
    act(() => byText('Chặn Huy')?.click());
    expect(onConfirm).toHaveBeenCalledTimes(1);

    render({ onConfirm, pending: true });
    const working = byText('Đang xử lý…');
    expect(working?.getAttribute('aria-disabled')).toBe('true');
    expect(working?.hasAttribute('disabled')).toBe(false);
    act(() => working?.click());
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('Escape cancels, unless the action is running', () => {
    const onCancel = vi.fn();
    render({ onCancel });
    const dialog = container.querySelector('dialog');
    act(() => {
      dialog?.dispatchEvent(new Event('cancel', { cancelable: true }));
    });
    expect(onCancel).toHaveBeenCalledTimes(1);

    render({ onCancel, pending: true });
    act(() => {
      container.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }));
    });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('shows a failure inside the dialog', () => {
    render({ error: 'Không chặn được' });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Không chặn được');
  });
});
