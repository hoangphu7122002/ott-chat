import type { LeaseStore } from './call-controller';

/**
 * The cross-tab call lease, in `localStorage` (see `model/call-lease.ts` for the
 * rule). Wrapped in try/catch end to end: storage can be unavailable or throw in
 * a private window or with site data blocked, and a call must still work there —
 * it then simply cannot see another tab, which is the same as there being none.
 */
export const LEASE_STORAGE_KEY = 'ott.call.lease';

export function createLeaseStore(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): LeaseStore {
  return {
    read() {
      try {
        return storage?.getItem(LEASE_STORAGE_KEY) ?? null;
      } catch {
        return null;
      }
    },
    write(value) {
      try {
        if (value === null) storage?.removeItem(LEASE_STORAGE_KEY);
        else storage?.setItem(LEASE_STORAGE_KEY, value);
      } catch {
        // see above
      }
    },
  };
}

/** `window.localStorage`, or `null` where even reading the property throws. */
export function browserStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}
