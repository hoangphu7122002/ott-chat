// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@web/shared/i18n';
import { useUndoToast } from './UndoToast';
import type { ShowUndoToast } from './UndoToast';
import { UNDO_TOAST_MS } from './toast-model';

/** The toast as a person meets it: announced, undoable, and gone on its own. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;
let raise: (toast: ShowUndoToast) => void = () => undefined;

function Host() {
  const undo = useUndoToast();
  raise = undo.show;
  return undo.toastNode;
}

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(I18nProvider, { initialLocale: 'vi', children: createElement(Host) }));
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

const status = () => container.querySelector('[role="status"]');
const undoButton = () =>
  [...container.querySelectorAll('button')].find((button) => button.textContent === 'Hoàn tác');

describe('useUndoToast', () => {
  it('has its live region mounted before anything is announced', () => {
    expect(status()).not.toBeNull();
    expect(status()?.textContent).toBe('');
  });

  it('announces what happened and offers a verb-labelled Undo at the touch-target size', () => {
    act(() => raise({ message: 'Đã hủy lời mời kết bạn.', onUndo: () => undefined }));
    expect(status()?.textContent).toContain('Đã hủy lời mời kết bạn.');
    expect(undoButton()?.className).toContain('tap-target');
  });

  it('Undo runs the reversal once and removes the toast', () => {
    const onUndo = vi.fn();
    act(() => raise({ message: 'x', onUndo }));
    act(() => undoButton()?.click());
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(undoButton()).toBeUndefined();
  });

  it('goes away by itself after the duration, without running the reversal', () => {
    const onUndo = vi.fn();
    act(() => raise({ message: 'x', onUndo }));
    act(() => {
      vi.advanceTimersByTime(UNDO_TOAST_MS - 1);
    });
    expect(undoButton()).toBeDefined();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(undoButton()).toBeUndefined();
    expect(onUndo).not.toHaveBeenCalled();
  });

  it('waits while focus is inside it, so a keyboard user is not raced', () => {
    act(() => raise({ message: 'x', onUndo: () => undefined }));
    const button = undoButton();
    act(() => {
      button?.focus();
    });
    act(() => {
      vi.advanceTimersByTime(UNDO_TOAST_MS * 3);
    });
    expect(undoButton()).toBeDefined();
    act(() => {
      button?.blur();
    });
    act(() => {
      vi.advanceTimersByTime(UNDO_TOAST_MS);
    });
    expect(undoButton()).toBeUndefined();
  });

  it('a second toast replaces the first, and the first one never dismisses the second', () => {
    act(() => raise({ message: 'one', onUndo: () => undefined }));
    act(() => {
      vi.advanceTimersByTime(UNDO_TOAST_MS - 100);
    });
    act(() => raise({ message: 'two', onUndo: () => undefined }));
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(status()?.textContent).toContain('two');
  });
});
