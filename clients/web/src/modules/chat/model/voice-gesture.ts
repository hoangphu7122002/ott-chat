/**
 * The press-and-hold shortcut on the mic button, touch only (FR-5.14).
 *
 * Tap-to-start is the main path and needs no gesture at all (WCAG 2.5.1, 2.5.7);
 * this is a shortcut for people who know WhatsApp: hold to record, release to
 * send, slide left to cancel, slide up to lock. Every outcome has a visible
 * button in the recording bar, so nobody has to be able to drag.
 *
 * The classifier is a pure function of one pointer's travel and the time, so the
 * thresholds are testable without a touch screen.
 */

/** A press shorter than this is a tap (starts a hands-free take). */
export const HOLD_START_MS = 300;
/** How far left, in CSS pixels, a held finger cancels. */
export const CANCEL_DISTANCE_PX = 80;
/** How far up a held finger locks the take hands-free. */
export const LOCK_DISTANCE_PX = 80;
/** Wobble that is still "the same spot" while waiting for the hold. */
export const TAP_SLOP_PX = 12;

export interface GestureInput {
  /** Milliseconds since the pointer went down. */
  readonly heldMs: number;
  /** Horizontal travel since pointer down; negative is left. */
  readonly dx: number;
  /** Vertical travel since pointer down; negative is up. */
  readonly dy: number;
  /** The finger has lifted. */
  readonly released: boolean;
}

/**
 * - `pending`  — still deciding (down, under the hold time, hasn't moved far)
 * - `tap`      — lifted before the hold time: start a hands-free take
 * - `scroll`   — moved away before the hold time: the finger is scrolling, do nothing
 * - `holding`  — held past the hold time and still down: recording; release sends
 * - `send`     — lifted after holding: send
 * - `cancel`   — dragged left far enough (the dominant direction): cancel
 * - `lock`     — dragged up far enough (the dominant direction): keep recording hands-free
 */
export type GestureOutcome = 'pending' | 'tap' | 'scroll' | 'holding' | 'send' | 'cancel' | 'lock';

export function classifyGesture(input: GestureInput): GestureOutcome {
  const { heldMs, dx, dy, released } = input;
  const travelled = Math.hypot(dx, dy);

  if (heldMs < HOLD_START_MS) {
    if (released) return travelled > TAP_SLOP_PX ? 'scroll' : 'tap';
    return travelled > TAP_SLOP_PX ? 'scroll' : 'pending';
  }

  // Held: left and up are both "away from the button"; the larger pull decides,
  // so a thumb that drifts a little up while sliding left still cancels.
  const left = -dx;
  const up = -dy;
  if (left >= CANCEL_DISTANCE_PX && left >= up) return 'cancel';
  if (up >= LOCK_DISTANCE_PX && up > left) return 'lock';
  return released ? 'send' : 'holding';
}

/** What the recording bar hints at while held: nothing yet, "release to cancel" or "release to lock". */
export type GestureIntent = 'none' | 'cancel' | 'lock';

/** How far along the slide is: the bar shows the hint once the finger is past half the distance. */
export function gestureIntent(dx: number, dy: number): GestureIntent {
  const left = -dx;
  const up = -dy;
  if (left >= CANCEL_DISTANCE_PX / 2 && left >= up) return 'cancel';
  if (up >= LOCK_DISTANCE_PX / 2 && up > left) return 'lock';
  return 'none';
}
