/**
 * Lambda warm-up (D-185). A scheduled rule (`terraform/live/dev/warmer.tf`, off by default)
 * invokes a function's `live` alias with exactly `{"warmup":true}`. Importing the entrypoint
 * already did the expensive work (module-level init, AGENTS rule 8), so the invocation only has
 * to return, **before** anything that opens a connection: a database call every few minutes would
 * keep Neon awake around the clock (D-145). Pure, no I/O, no logging (a log line per ping is
 * ingest cost for nothing).
 */

/** The reply to a warm-up. Deliberately not API-Gateway-shaped: nobody reads it, and a
 * `statusCode` of 4xx/5xx here would look like a failure. */
export const WARMUP_REPLY = Object.freeze({ warmedUp: true });

/**
 * True only for an object whose single key is `warmup: true`. Every API Gateway event
 * (HTTP v2 or WebSocket) carries `requestContext` and more keys, so it can never match.
 */
export function isWarmupEvent(event: unknown): boolean {
  if (typeof event !== 'object' || event === null || Array.isArray(event)) return false;
  const keys = Object.keys(event);
  return keys.length === 1 && keys[0] === 'warmup' && (event as { warmup?: unknown }).warmup === true;
}

/** Wraps a Lambda handler: a warm-up returns at once and never reaches `handler`. */
export function withWarmup<E, R>(
  handler: (event: E) => Promise<R>,
): (event: E) => Promise<R | typeof WARMUP_REPLY> {
  return async (event: E) => (isWarmupEvent(event) ? WARMUP_REPLY : handler(event));
}
