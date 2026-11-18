/** What a shared connection must be able to do — `ChatSocket` satisfies it. */
export interface Connectable {
  connect(): void;
  disconnect(): void;
}

export interface SharedConnection<T extends Connectable> {
  /**
   * Takes a reference on the one live connection, creating (and connecting) it
   * if nobody holds one. Returns that reference's release; calling it twice is
   * harmless. When the last reference is released the connection is torn down —
   * deferred by one tick, see `defer` below.
   *
   * `key` is whatever the connection was built from (the chat service and the
   * signed-in user, say), compared part by part. A caller arriving with a
   * different key replaces the connection rather than silently sharing one
   * built from something else.
   */
  acquire(key: readonly unknown[], create: () => T): () => void;
  /** The live connection, or `null` when nobody holds one. */
  current(): T | null;
}

interface Entry<T> {
  readonly key: readonly unknown[];
  readonly resource: T;
  refs: number;
  destroyed: boolean;
  cancelTeardown: (() => void) | null;
}

function sameKey(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((part, index) => part === b[index]);
}

function defaultDefer(run: () => void): () => void {
  const handle = setTimeout(run, 0);
  return () => clearTimeout(handle);
}

/**
 * One connection shared by every caller, reference-counted (D-110: one socket
 * per session, not per screen).
 *
 * `useChatSocket` is called once, by the signed-in shell (`RootLayout`), so
 * the count is 1 for the whole session and navigation never touches it. The
 * grace below is only for the cases where a holder is replaced in one commit:
 * counting alone would close the socket in that gap and reopen it a moment
 * later. So the last release only *schedules* the teardown, and an `acquire`
 * that arrives before it runs (React StrictMode's synchronous
 * mount→cleanup→mount, say) cancels it. It is NOT a bridge across screens: a
 * consumer mounted per page loses the connection on any route without one. `defer` is
 * injectable so a test never waits on a real timer.
 */
export function createSharedConnection<T extends Connectable>(
  options: { readonly defer?: (run: () => void) => () => void } = {},
): SharedConnection<T> {
  const defer = options.defer ?? defaultDefer;
  let entry: Entry<T> | null = null;

  function destroy(target: Entry<T>): void {
    if (target.destroyed) return;
    target.destroyed = true;
    target.cancelTeardown?.();
    target.cancelTeardown = null;
    target.resource.disconnect();
    if (entry === target) entry = null;
  }

  return {
    acquire(key, create) {
      if (entry !== null && !sameKey(entry.key, key)) destroy(entry);

      if (entry === null) {
        const created: Entry<T> = {
          key,
          resource: create(),
          refs: 0,
          destroyed: false,
          cancelTeardown: null,
        };
        entry = created;
        created.resource.connect();
      }

      const held = entry;
      held.cancelTeardown?.();
      held.cancelTeardown = null;
      held.refs += 1;

      let released = false;
      return () => {
        if (released) return;
        released = true;
        held.refs -= 1;
        if (held.refs > 0 || held.destroyed) return;
        held.cancelTeardown = defer(() => {
          held.cancelTeardown = null;
          if (held.refs === 0) destroy(held);
        });
      };
    },

    current() {
      return entry?.resource ?? null;
    },
  };
}
