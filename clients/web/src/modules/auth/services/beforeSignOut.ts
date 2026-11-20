/**
 * Work that must happen **while the session still works**, before sign-out ends it — today, retiring
 * this phone's push token on the server (D-189): `DELETE /devices/{token}` needs the bearer token that
 * sign-out is about to remove. `SessionEnd` (`hooks/sessionEnd.ts`) runs *after* it, when that call can
 * no longer be made.
 *
 * Auth cannot import the modules that need this, so they register here and `signOut` runs them.
 */
export type BeforeSignOutHandler = () => Promise<void>;

const handlers = new Set<BeforeSignOutHandler>();

/** How long sign-out waits for them: a slow server must never keep a person signed in. */
export const BEFORE_SIGN_OUT_DEADLINE_MS = 4000;

export function registerBeforeSignOut(handler: BeforeSignOutHandler): () => void {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

/** Runs every handler, waits at most `deadlineMs` for all of them, and never throws. */
export async function runBeforeSignOut(deadlineMs: number = BEFORE_SIGN_OUT_DEADLINE_MS): Promise<void> {
  if (handlers.size === 0) return;
  const work = Promise.allSettled([...handlers].map((handler) => handler())).then(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, deadlineMs);
  });
  try {
    await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}
