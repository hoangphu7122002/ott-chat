/**
 * What has to happen on this device when one user's session ends — sign-out,
 * or a different user signing in in the same tab (D-119, release #10 T5).
 *
 * Auth cannot do it itself: the work (wipe the user's storage, clear the
 * query cache, reset the stores) needs the storage that is opened *inside*
 * `AuthProvider`, for the signed-in user. So whatever holds that storage
 * registers a handler here, and `useAuth` runs it — and waits for it —
 * before it lets the next state render.
 */
export interface SessionEnd {
  /** Registers `handler`; returns what unregisters it. */
  register(handler: SessionEndHandler): () => void;
  /** Runs every handler and waits for all of them. A failed one is logged, never thrown. */
  run(previousUserId: string): Promise<void>;
}

/**
 * Given the id of the user whose session ended — so it can delete what is
 * named after them even when nothing of theirs was ever opened in this tab.
 */
export type SessionEndHandler = (previousUserId: string) => Promise<void>;

export function createSessionEnd(): SessionEnd {
  const handlers = new Set<SessionEndHandler>();
  return {
    register: (handler) => {
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    },
    run: async (previousUserId) => {
      const results = await Promise.allSettled([...handlers].map((handler) => handler(previousUserId)));
      for (const result of results) {
        // Sign-out must still complete: a wipe that failed is a copy left on
        // disk, which is bad, but a user who cannot sign out is worse.
        if (result.status === 'rejected') console.error('Ending the session failed', result.reason);
      }
    },
  };
}

/**
 * Whether going from `previousUserId` to `nextUserId` ends a session: someone
 * was signed in, and now it is nobody, or somebody else. A token refresh for
 * the same user, or the first session read on load, does not.
 */
export function endsSession(previousUserId: string | null, nextUserId: string | null): boolean {
  return previousUserId !== null && previousUserId !== nextUserId;
}

/**
 * Orders auth transitions so that the session end finishes before the next
 * state is applied. `apply` is called once per transition, in order; when a
 * transition ends a session, `onEnding` is applied first (a state that renders
 * none of the old user's screens), then `sessionEnd.run(previousUserId)` is awaited, and only
 * then is the new state applied. A transition that arrives meanwhile queues
 * behind it, so user B's screens can never render before user A's data is gone.
 */
export function createAuthTransitions<State>(options: {
  sessionEnd: SessionEnd;
  userIdOf(state: State): string | null;
  apply(state: State): void;
  onEnding(): void;
}): (next: State) => Promise<void> {
  let previousUserId: string | null = null;
  let queue: Promise<void> = Promise.resolve();

  return (next) => {
    queue = queue.then(async () => {
      const nextUserId = options.userIdOf(next);
      const ended = previousUserId;
      previousUserId = nextUserId;
      if (ended !== null && endsSession(ended, nextUserId)) {
        options.onEnding();
        await options.sessionEnd.run(ended);
      }
      options.apply(next);
    });
    return queue;
  };
}
