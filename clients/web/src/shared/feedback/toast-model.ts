/**
 * The state of the undo toast, as a pure reducer (no JSX, no timers, no DOM).
 *
 * One toast at a time: a newer one replaces the older, because two stacked
 * "Undo" buttons make it unclear which action each one reverses. Each toast has
 * an id so a timer that fires late for a toast that was already replaced
 * cannot dismiss its successor — that is the one bug this shape exists to
 * prevent, and it is a one-line test rather than a flaky timing check.
 */

/**
 * How long an undo stays offered. WCAG 2.2.1 (timing adjustable) asks for
 * enough time to react; 8 s is the floor for a one-line message with a button,
 * and the component pauses the countdown while the toast is hovered or focused.
 */
export const UNDO_TOAST_MS = 8000;

export interface Toast {
  readonly id: number;
  readonly message: string;
  readonly undoLabel: string;
  readonly durationMs: number;
  readonly onUndo: () => void;
}

export interface ToastState {
  readonly current: Toast | null;
  readonly nextId: number;
}

export type ToastAction =
  | {
      readonly type: 'show';
      readonly message: string;
      readonly undoLabel: string;
      readonly onUndo: () => void;
      readonly durationMs?: number;
    }
  | { readonly type: 'dismiss'; readonly id: number }
  | { readonly type: 'clear' };

export const EMPTY_TOASTS: ToastState = { current: null, nextId: 1 };

export function toastReducer(state: ToastState, action: ToastAction): ToastState {
  switch (action.type) {
    case 'show':
      return {
        nextId: state.nextId + 1,
        current: {
          id: state.nextId,
          message: action.message,
          undoLabel: action.undoLabel,
          onUndo: action.onUndo,
          durationMs: action.durationMs ?? UNDO_TOAST_MS,
        },
      };
    case 'dismiss':
      // A stale timer (or a second click) for a toast that is already gone.
      return state.current?.id === action.id ? { ...state, current: null } : state;
    case 'clear':
      return state.current === null ? state : { ...state, current: null };
  }
}
