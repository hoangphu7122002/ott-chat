/**
 * One send at a time per conversation (FR-3.3, NFR-4). The server assigns `seq`
 * at INSERT in the order requests are *processed*, and parallel requests are
 * processed in whatever order the Lambdas happen to run — so five messages typed
 * 1..5 could be stored 4 1 2 3 5. Starting message n+1 only once message n has
 * been answered makes the order the user typed the order the server numbers.
 *
 * Pure: no React, no network. A task that rejects or resolves with a failure
 * never blocks the ones queued behind it.
 */
export interface SendQueue {
  /** Runs `task` after every task already queued under `key` has settled. */
  enqueue<T>(key: string, task: () => Promise<T>): Promise<T>;
}

export function createSendQueue(): SendQueue {
  const tails = new Map<string, Promise<unknown>>();

  return {
    enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
      const previous = tails.get(key) ?? Promise.resolve();
      const run = previous.then(task, task);
      const tail = run.then(
        () => undefined,
        () => undefined,
      );
      tails.set(key, tail);
      void tail.then(() => {
        if (tails.get(key) === tail) tails.delete(key);
      });
      return run;
    },
  };
}
