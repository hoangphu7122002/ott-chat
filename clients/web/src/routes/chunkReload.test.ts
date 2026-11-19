import { describe, expect, it, vi } from 'vitest';
import {
  CHUNK_RELOAD_KEY,
  CHUNK_RELOAD_WINDOW_MS,
  claimChunkReload,
  guardedImport,
  isChunkLoadError,
} from './chunkReload';
import type { ReloadGuardStorage } from './chunkReload';

function memoryStorage(initial: Record<string, string> = {}): ReloadGuardStorage {
  const data = new Map(Object.entries(initial));
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) };
}

describe('isChunkLoadError', () => {
  it.each([
    'Failed to fetch dynamically imported module: https://x.test/assets/ProfilePage-abc.js',
    'error loading dynamically imported module: https://x.test/assets/a.js',
    'Importing a module script failed.',
    'Loading chunk 12 failed.',
    'Unable to preload CSS for /assets/a.css',
  ])('recognises %s', (message) => {
    expect(isChunkLoadError(new TypeError(message))).toBe(true);
  });

  it('recognises a ChunkLoadError by name, and ignores unrelated errors', () => {
    const named = new Error('x');
    named.name = 'ChunkLoadError';
    expect(isChunkLoadError(named)).toBe(true);
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
    expect(isChunkLoadError({ message: 'Failed to fetch dynamically imported module' })).toBe(false);
  });
});

describe('claimChunkReload', () => {
  it('allows the first reload and refuses the second inside the window', () => {
    const storage = memoryStorage();
    expect(claimChunkReload(storage, 1_000_000)).toBe(true);
    expect(storage.getItem(CHUNK_RELOAD_KEY)).toBe('1000000');
    expect(claimChunkReload(storage, 1_000_000 + 5_000)).toBe(false);
    expect(claimChunkReload(storage, 1_000_000 + CHUNK_RELOAD_WINDOW_MS - 1)).toBe(false);
  });

  it('allows another after the window (a later deploy in a long-lived tab)', () => {
    const storage = memoryStorage({ [CHUNK_RELOAD_KEY]: '1000000' });
    expect(claimChunkReload(storage, 1_000_000 + CHUNK_RELOAD_WINDOW_MS)).toBe(true);
  });

  it('does not block forever on a record from the future', () => {
    expect(claimChunkReload(memoryStorage({ [CHUNK_RELOAD_KEY]: '9000000' }), 1_000_000)).toBe(true);
  });

  it('never reloads without a working guard', () => {
    expect(claimChunkReload(null, 1)).toBe(false);
    const throwing: ReloadGuardStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => undefined,
    };
    expect(claimChunkReload(throwing, 1)).toBe(false);
  });
});

describe('guardedImport', () => {
  const chunkError = () => new TypeError('Failed to fetch dynamically imported module: /assets/x.js');

  it('passes a successful import through without reloading', async () => {
    const reload = vi.fn(() => true);
    await expect(guardedImport(() => Promise.resolve({ ok: 1 }), reload)()).resolves.toEqual({ ok: 1 });
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads once on a chunk error and never settles (the page is going away)', async () => {
    const reload = vi.fn(() => true);
    let settled = false;
    void guardedImport(() => Promise.reject(chunkError()), reload)().then(
      () => (settled = true),
      () => (settled = true),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(settled).toBe(false);
  });

  it('rethrows the chunk error when the guard refuses, so the router shows its error screen', async () => {
    const error = chunkError();
    await expect(
      guardedImport(
        () => Promise.reject(error),
        () => false,
      )(),
    ).rejects.toBe(error);
  });

  it('rethrows other errors without reloading', async () => {
    const reload = vi.fn(() => true);
    const error = new Error('boom');
    await expect(guardedImport(() => Promise.reject(error), reload)()).rejects.toBe(error);
    expect(reload).not.toHaveBeenCalled();
  });
});
