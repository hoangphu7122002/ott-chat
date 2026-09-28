import type { RouterHistory } from '@tanstack/react-router';
import { recordOwner, shouldLeave } from './historyOwners';
import type { HistoryOwners } from './historyOwners';

/** Per tab, like the history it describes. */
export const HISTORY_OWNERS_KEY = 'ott.historyOwners';

export interface HistoryGuard {
  /**
   * Who is signed in now: an `ownerTag`, `null` signed out, or `undefined`
   * while auth is still loading (nothing is decided until it is known).
   */
  setCurrent(tag: string | null | undefined): void;
  /** The session ended: every tag goes, so nothing of it stays and none of its entries is reachable. */
  clear(): void;
  stop(): void;
}

/**
 * Applies `historyOwners.ts` to a history (Q-12): every location the current
 * user reaches is recorded as theirs, and a Back or Forward onto a
 * conversation someone else opened is replaced with `/`.
 *
 * `arrivedByTraversal` is how this document itself was reached: Back into an
 * entry left by an earlier document (sign-out on `/profile` is a full load)
 * starts a new document, and that load is a traversal too. It is checked once
 * the user is known.
 */
export function startHistoryGuard(
  history: RouterHistory,
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
  arrivedByTraversal: boolean,
): HistoryGuard {
  let current: string | null | undefined;
  let pendingTraversal = arrivedByTraversal;

  const check = (traversal: boolean) => {
    if (current === undefined) {
      pendingTraversal ||= traversal;
      return;
    }
    const owners = load(storage);
    const { pathname } = history.location;
    if (traversal && shouldLeave(owners, pathname, current)) {
      history.replace('/');
      return;
    }
    if (current === null) return;
    const next = recordOwner(owners, pathname, current);
    if (next !== owners) save(storage, next);
  };

  const unsubscribe = history.subscribe(({ action }) => {
    check(action.type === 'BACK' || action.type === 'FORWARD' || action.type === 'GO');
  });

  return {
    setCurrent: (tag) => {
      current = tag;
      if (tag === undefined) return;
      const traversal = pendingTraversal;
      pendingTraversal = false;
      check(traversal);
    },
    clear: () => {
      current = null;
      try {
        storage?.removeItem(HISTORY_OWNERS_KEY);
      } catch {
        // Blocked storage held nothing to begin with.
      }
    },
    stop: unsubscribe,
  };
}

function load(storage: Pick<Storage, 'getItem'> | null): HistoryOwners {
  try {
    const raw = storage?.getItem(HISTORY_OWNERS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return typeof parsed === 'object' && parsed !== null ? (parsed as HistoryOwners) : {};
  } catch {
    return {};
  }
}

function save(storage: Pick<Storage, 'setItem'> | null, owners: HistoryOwners): void {
  try {
    storage?.setItem(HISTORY_OWNERS_KEY, JSON.stringify(owners));
  } catch {
    // Storage full or blocked: the guard then protects only what it already holds.
  }
}
