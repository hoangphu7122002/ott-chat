import { describe, expect, it, vi } from 'vitest';
import { PLAYED_STORAGE_KEY, createPlayedStore } from './playedStore';

/** A `Storage` that is only a map, so persistence is observable without a DOM. */
function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, value),
  };
}

describe('the played store', () => {
  it('remembers a message under the one key, and a new store over the same storage reads it back', () => {
    const storage = memoryStorage();
    const first = createPlayedStore(storage);
    expect(first.has('m1')).toBe(false);
    first.mark('m1');
    expect(first.has('m1')).toBe(true);
    expect(JSON.parse(storage.getItem(PLAYED_STORAGE_KEY) ?? 'null')).toEqual(['m1']);

    const reloaded = createPlayedStore(storage);
    expect(reloaded.has('m1')).toBe(true);
    expect(reloaded.has('m2')).toBe(false);
  });

  it('wakes subscribers on a new mark, and not on a repeat', () => {
    const store = createPlayedStore(memoryStorage());
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    store.mark('m1');
    store.mark('m1');
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    store.mark('m2');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('hands back the same set object until something changes (a stable snapshot for React)', () => {
    const store = createPlayedStore(memoryStorage());
    expect(store.get()).toBe(store.get());
    const before = store.get();
    store.mark('m1');
    expect(store.get()).not.toBe(before);
  });

  it('survives corrupt storage', () => {
    const store = createPlayedStore(memoryStorage({ [PLAYED_STORAGE_KEY]: '{{{' }));
    expect(store.get().size).toBe(0);
    store.mark('m1');
    expect(store.has('m1')).toBe(true);
  });

  it('survives storage that throws on every call: playback still works, the dot just returns after a reload', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
    } as unknown as Storage;
    const store = createPlayedStore(broken);
    expect(() => store.mark('m1')).not.toThrow();
    expect(store.has('m1')).toBe(true);
  });

  it('works with no storage at all', () => {
    const store = createPlayedStore(undefined);
    store.mark('m1');
    expect(store.has('m1')).toBe(true);
  });
});
