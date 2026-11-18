/**
 * "This tab is signing in with an email code" — a flag, so the app can tell the
 * session that `verifyOtp` creates (which may be a brand-new account that has
 * no name yet) from a password or Google sign-in, which never asks for one.
 *
 * `sessionStorage`, not memory: a reload on the name step must land on the name
 * step again, not in the app under a name derived from the email. It is
 * per-tab and gone when the tab is, and every read and write is guarded —
 * storage can throw in a private window or when site data is blocked, and the
 * worst outcome of that is only that the name step is skipped.
 */
const KEY = 'ott.auth.codeSignIn';

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export const codeSignInMarker = {
  mark(): void {
    try {
      storage()?.setItem(KEY, '1');
    } catch {
      /* see above */
    }
  },
  isMarked(): boolean {
    try {
      return storage()?.getItem(KEY) === '1';
    } catch {
      return false;
    }
  },
  clear(): void {
    try {
      storage()?.removeItem(KEY);
    } catch {
      /* see above */
    }
  },
};
