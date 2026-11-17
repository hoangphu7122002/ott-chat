import { describe, expect, it } from 'vitest';
import { EMPTY_TOASTS, UNDO_TOAST_MS, toastReducer } from './toast-model';

const show = (message: string, onUndo: () => void = () => undefined) =>
  ({ type: 'show', message, undoLabel: 'Undo', onUndo }) as const;

describe('toastReducer', () => {
  it('shows a toast with the default duration', () => {
    const state = toastReducer(EMPTY_TOASTS, show('Request cancelled'));
    expect(state.current).toMatchObject({ message: 'Request cancelled', durationMs: UNDO_TOAST_MS });
  });

  it('replaces the current toast: only one Undo is ever offered', () => {
    const first = toastReducer(EMPTY_TOASTS, show('one'));
    const second = toastReducer(first, show('two'));
    expect(second.current?.message).toBe('two');
    expect(second.current?.id).not.toBe(first.current?.id);
  });

  it('a late timer for a replaced toast does not dismiss its successor', () => {
    const first = toastReducer(EMPTY_TOASTS, show('one'));
    const staleId = first.current?.id ?? -1;
    const second = toastReducer(first, show('two'));
    expect(toastReducer(second, { type: 'dismiss', id: staleId }).current?.message).toBe('two');
  });

  it('dismisses the toast it names', () => {
    const state = toastReducer(EMPTY_TOASTS, show('one'));
    const id = state.current?.id ?? -1;
    expect(toastReducer(state, { type: 'dismiss', id }).current).toBeNull();
  });

  it('clear removes whatever is showing and is a no-op on an empty state', () => {
    const state = toastReducer(EMPTY_TOASTS, show('one'));
    expect(toastReducer(state, { type: 'clear' }).current).toBeNull();
    expect(toastReducer(EMPTY_TOASTS, { type: 'clear' })).toBe(EMPTY_TOASTS);
  });

  it('keeps the undo callback so the view can call it', () => {
    let undone = 0;
    const state = toastReducer(
      EMPTY_TOASTS,
      show('x', () => {
        undone += 1;
      }),
    );
    state.current?.onUndo();
    expect(undone).toBe(1);
  });
});
