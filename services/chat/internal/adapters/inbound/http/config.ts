/**
 * FR-5.12, D-149 — the edit window from the environment, in milliseconds.
 *
 * `CHAT_EDIT_WINDOW_MINUTES` is a positive number of minutes (fractions allowed,
 * which is what lets a test or a demo use a ten-second window). Unset, empty,
 * zero, negative or not a number all answer `undefined`, so `ChatDeps` falls
 * back to the contract's `EDIT_WINDOW_MS` — a typo in a Lambda variable must
 * not turn editing off, or open it for ever.
 *
 * Read in the two places that build `ChatDeps` (the Lambda entrypoint and the
 * dev server) so they cannot parse it two ways.
 */
export function readEditWindowMs(env: Readonly<Record<string, string | undefined>>): number | undefined {
  const raw = env['CHAT_EDIT_WINDOW_MINUTES'];
  if (raw === undefined || raw.trim().length === 0) return undefined;
  const minutes = Number(raw);
  return Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes * 60_000) : undefined;
}
