/**
 * FR-8.2 — several reactions on the same message, close together, coalesce
 * into one notification. "Close together" is a business rule, not a database
 * constraint (`change-database`: constraints are for mechanisms, never for
 * rules) — so it lives here, pure and unit-testable without Docker.
 *
 * Five minutes is deliberately generous: the intent is "a burst of taps",
 * not "the same second". No requirement pins the exact number down, so this
 * is a starting point to revisit if product feedback says otherwise — not a
 * value anything else depends on structurally.
 */
export const COALESCE_WINDOW_MS = 5 * 60 * 1000;

/**
 * Whether a new reaction should merge into the notification last updated at
 * `lastUpdatedAt`, given the current time `now`. Boundary-inclusive: a gap of
 * exactly `windowMs` still coalesces, so the window is closed, not open.
 */
export function withinCoalesceWindow(
  lastUpdatedAt: Date,
  now: Date,
  windowMs: number = COALESCE_WINDOW_MS,
): boolean {
  return now.getTime() - lastUpdatedAt.getTime() <= windowMs;
}
