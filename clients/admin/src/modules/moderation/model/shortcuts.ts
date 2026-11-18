export type ShortcutAction =
  'approve' | 'reject' | 'next' | 'prev' | 'select' | 'details' | 'undo' | 'clear' | 'help';

/** The slice of a `KeyboardEvent` the resolver reads, so it can be tested without a DOM. */
export interface KeyLike {
  readonly key: string;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
  /** An `EventTarget` in the browser; a plain object in tests. */
  readonly target?: unknown;
}

/** `<input>` types that hold no text: a focused checkbox is not "typing". */
const NON_TEXT_INPUTS = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'range',
  'color',
  'file',
  'image',
]);

/** A field the person types into: single-letter shortcuts must leave it alone. */
export function isTypingTarget(target: unknown): boolean {
  if (typeof target !== 'object' || target === null) return false;
  const { tagName, isContentEditable, type } = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    type?: unknown;
  };
  if (isContentEditable === true) return true;
  const tag = typeof tagName === 'string' ? tagName.toUpperCase() : '';
  if (tag === 'INPUT') return !(typeof type === 'string' && NON_TEXT_INPUTS.has(type.toLowerCase()));
  return tag === 'TEXTAREA' || tag === 'SELECT';
}

/** Listed once: the handler reads it and so does the help popover, so they cannot disagree. */
export const SHORTCUTS: readonly {
  readonly action: ShortcutAction;
  readonly keys: readonly string[];
}[] = [
  { action: 'approve', keys: ['A'] },
  { action: 'reject', keys: ['R'] },
  { action: 'next', keys: ['J', '↓'] },
  { action: 'prev', keys: ['K', '↑'] },
  { action: 'select', keys: ['X'] },
  { action: 'details', keys: ['E'] },
  { action: 'undo', keys: ['U'] },
  { action: 'clear', keys: ['Esc'] },
];

const BY_KEY: Readonly<Record<string, ShortcutAction>> = {
  a: 'approve',
  r: 'reject',
  j: 'next',
  arrowdown: 'next',
  k: 'prev',
  arrowup: 'prev',
  x: 'select',
  e: 'details',
  u: 'undo',
  escape: 'clear',
  '?': 'help',
};

/**
 * The action a keystroke means, or `null` to leave it alone.
 *
 * `enabled` is false while a dialog is open. Typing in a field, and any chord
 * with Ctrl/Cmd/Alt (Cmd+R reloads, Ctrl+A selects all text), never trigger one.
 */
export function resolveShortcut(event: KeyLike, enabled: boolean): ShortcutAction | null {
  if (!enabled) return null;
  if (event.ctrlKey === true || event.metaKey === true || event.altKey === true) return null;
  if (isTypingTarget(event.target)) return null;
  return BY_KEY[event.key.toLowerCase()] ?? null;
}
