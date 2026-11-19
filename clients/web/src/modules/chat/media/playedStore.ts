import { markPlayed, parsePlayed, serializePlayed } from '@web/modules/chat/model/voice-playback';

/** One `localStorage` key for every message played on this device. Namespaced like `ott.auth.token`. */
export const PLAYED_STORAGE_KEY = 'ott.voice.played';

export interface PlayedStore {
  get(): ReadonlySet<string>;
  has(id: string): boolean;
  mark(id: string): void;
  subscribe(listener: () => void): () => void;
}

/** `localStorage`, or `undefined` where even touching it throws (blocked site data, a private window). */
function browserStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Which voice messages have been played, on this device (see `voice-playback.ts`
 * for why that is local). Every read and write is wrapped: a blocked or full
 * storage means the dot comes back after a reload, never that playback breaks.
 * The in-memory set is the truth for this tab; storage only carries it across
 * reloads and, through the `storage` event, to other tabs.
 */
export function createPlayedStore(storage: Storage | undefined = browserStorage()): PlayedStore {
  let current: ReadonlySet<string> | null = null;
  const listeners = new Set<() => void>();

  const read = (): ReadonlySet<string> => {
    if (current !== null) return current;
    let raw: string | null = null;
    try {
      raw = storage?.getItem(PLAYED_STORAGE_KEY) ?? null;
    } catch {
      raw = null;
    }
    current = parsePlayed(raw);
    return current;
  };

  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };

  // Another tab played something: forget the cache and let subscribers re-read.
  if (typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('storage', (event: StorageEvent) => {
      if (event.key !== PLAYED_STORAGE_KEY) return;
      current = null;
      notify();
    });
  }

  return {
    get: read,
    has: (id) => read().has(id),
    mark(id) {
      const before = read();
      const after = markPlayed(before, id);
      if (after === before) return;
      current = after;
      try {
        storage?.setItem(PLAYED_STORAGE_KEY, serializePlayed(after));
      } catch {
        // Quota or blocked: the dot returns after a reload. Nothing else is lost.
      }
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The one the app uses. */
export const playedStore: PlayedStore = createPlayedStore();
