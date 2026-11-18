import { describe, expect, it } from 'vitest';
import { SHORTCUTS, isTypingTarget, resolveShortcut } from './shortcuts';

const press = (key: string, extra: Record<string, unknown> = {}) => ({ key, ...extra });

describe('resolveShortcut', () => {
  it('maps the documented keys, case-insensitively', () => {
    expect(resolveShortcut(press('a'), true)).toBe('approve');
    expect(resolveShortcut(press('A'), true)).toBe('approve');
    expect(resolveShortcut(press('r'), true)).toBe('reject');
    expect(resolveShortcut(press('j'), true)).toBe('next');
    expect(resolveShortcut(press('ArrowDown'), true)).toBe('next');
    expect(resolveShortcut(press('k'), true)).toBe('prev');
    expect(resolveShortcut(press('ArrowUp'), true)).toBe('prev');
    expect(resolveShortcut(press('x'), true)).toBe('select');
    expect(resolveShortcut(press('e'), true)).toBe('details');
    expect(resolveShortcut(press('u'), true)).toBe('undo');
    expect(resolveShortcut(press('Escape'), true)).toBe('clear');
    expect(resolveShortcut(press('?'), true)).toBe('help');
  });

  it('ignores keys it does not own', () => {
    expect(resolveShortcut(press('q'), true)).toBeNull();
    expect(resolveShortcut(press('Enter'), true)).toBeNull();
    expect(resolveShortcut(press(' '), true)).toBeNull();
  });

  it('does nothing while a dialog is open', () => {
    expect(resolveShortcut(press('a'), false)).toBeNull();
    expect(resolveShortcut(press('Escape'), false)).toBeNull();
  });

  it('does nothing while typing in a field', () => {
    for (const tagName of ['INPUT', 'input', 'TEXTAREA', 'SELECT']) {
      expect(resolveShortcut(press('a', { target: { tagName } }), true)).toBeNull();
    }
    expect(
      resolveShortcut(press('r', { target: { tagName: 'DIV', isContentEditable: true } }), true),
    ).toBeNull();
  });

  it('still works from a button, a row or a checkbox', () => {
    expect(resolveShortcut(press('a', { target: { tagName: 'BUTTON' } }), true)).toBe('approve');
    expect(resolveShortcut(press('x', { target: { tagName: 'TR' } }), true)).toBe('select');
    expect(resolveShortcut(press('a', { target: { tagName: 'INPUT', type: 'checkbox' } }), true)).toBe(
      'approve',
    );
    expect(resolveShortcut(press('a', { target: { tagName: 'INPUT', type: 'search' } }), true)).toBeNull();
  });

  it('leaves browser chords alone (Cmd+R reloads, Ctrl+A selects all)', () => {
    expect(resolveShortcut(press('r', { metaKey: true }), true)).toBeNull();
    expect(resolveShortcut(press('a', { ctrlKey: true }), true)).toBeNull();
    expect(resolveShortcut(press('e', { altKey: true }), true)).toBeNull();
  });
});

describe('isTypingTarget', () => {
  it('is false for no target', () => {
    expect(isTypingTarget(null)).toBe(false);
    expect(isTypingTarget(undefined)).toBe(false);
    expect(isTypingTarget('x')).toBe(false);
  });
});

describe('SHORTCUTS (what the help popover lists)', () => {
  it('lists every action the resolver can return, except help itself', () => {
    const resolvable = new Set(
      ['a', 'r', 'j', 'k', 'x', 'e', 'u', 'Escape'].map((key) => resolveShortcut(press(key), true)),
    );
    expect(new Set(SHORTCUTS.map((s) => s.action))).toEqual(resolvable);
  });
});
