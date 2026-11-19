import { parsePending, serialisePending } from '@admin/modules/auth/model/googleCode';
import type { PendingCode } from '@admin/modules/auth/model/googleCode';

/**
 * "This tab is on the code step after Google" — so a reload lands there again
 * instead of on the landing. `sessionStorage`: this tab's, gone with it. Every
 * access is guarded: storage can throw (private window, blocked site data), and
 * the worst outcome is that a reload starts the sign-in over.
 */
const KEY = 'ott.admin.googleCode';

export const pendingCode = {
  read(nowMs: number = Date.now()): PendingCode | null {
    try {
      return parsePending(window.sessionStorage.getItem(KEY), nowMs);
    } catch {
      return null;
    }
  },
  write(pending: PendingCode): void {
    try {
      window.sessionStorage.setItem(KEY, serialisePending(pending));
    } catch {
      // Not remembered: a reload starts over, which is safe.
    }
  },
  clear(): void {
    try {
      window.sessionStorage.removeItem(KEY);
    } catch {
      // Nothing to clear.
    }
  },
};
