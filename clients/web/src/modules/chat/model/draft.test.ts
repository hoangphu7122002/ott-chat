// Run: pnpm exec vitest run clients/web/src/modules/chat/model/draft.test.ts
import { describe, expect, it } from 'vitest';
import type { DraftStorage } from './draft';
import { clearDraft, draftKey, loadDraft, saveDraft } from './draft';

function memoryStorage(): DraftStorage & { readonly data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const throwing: DraftStorage = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('quota');
  },
  removeItem: () => {
    throw new Error('blocked');
  },
};

describe('draft storage', () => {
  it('restores what was saved, per conversation', () => {
    const storage = memoryStorage();
    saveDraft(storage, 'a', 'hello');
    saveDraft(storage, 'b', 'xin chào');
    expect(loadDraft(storage, 'a')).toBe('hello');
    expect(loadDraft(storage, 'b')).toBe('xin chào');
    expect(loadDraft(storage, 'c')).toBe('');
  });

  it('keys by conversation id', () => {
    const storage = memoryStorage();
    saveDraft(storage, 'abc', 'x');
    expect(storage.data.has(draftKey('abc'))).toBe(true);
  });

  it('removes the entry when the draft is emptied', () => {
    const storage = memoryStorage();
    saveDraft(storage, 'a', 'hello');
    saveDraft(storage, 'a', '   ');
    expect(storage.data.size).toBe(0);
  });

  it('clears on send', () => {
    const storage = memoryStorage();
    saveDraft(storage, 'a', 'hello');
    clearDraft(storage, 'a');
    expect(loadDraft(storage, 'a')).toBe('');
  });

  it('keeps newlines and surrounding spaces exactly', () => {
    const storage = memoryStorage();
    saveDraft(storage, 'a', ' line 1\nline 2 ');
    expect(loadDraft(storage, 'a')).toBe(' line 1\nline 2 ');
  });

  it('never throws when storage is blocked, full, or absent', () => {
    expect(() => saveDraft(throwing, 'a', 'x')).not.toThrow();
    expect(() => clearDraft(throwing, 'a')).not.toThrow();
    expect(loadDraft(throwing, 'a')).toBe('');
    expect(() => saveDraft(null, 'a', 'x')).not.toThrow();
    expect(() => clearDraft(null, 'a')).not.toThrow();
    expect(loadDraft(null, 'a')).toBe('');
  });
});
