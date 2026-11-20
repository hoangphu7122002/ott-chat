/**
 * The wait between two "send me an email" presses (FR-1.7). Supabase lets one
 * address ask for a password reset once every 60 s; the button says so with a
 * countdown instead of failing on the second press.
 *
 * Pure: the clock is a number the caller passes in (`now`, epoch ms), never read
 * here, so a test needs no fake timers. The cooldown is keyed on the address it
 * was earned by: Supabase's limit is per user, so correcting a mistyped address
 * is not blocked by the wait the wrong one started.
 */
export const RESET_LINK_COOLDOWN_SECONDS = 60;

export interface Cooldown {
  /** The normalised address this wait belongs to. */
  readonly key: string;
  /** Epoch ms at which the wait is over. */
  readonly endsAt: number;
}

/** `"  An@Example.COM "` → `"an@example.com"`: the same address always has the same key. */
export function cooldownKey(email: string): string {
  return email.trim().toLowerCase();
}

/** A wait that starts at `now` and lasts `seconds` (also how a 429 *restarts* one). */
export function startCooldown(
  email: string,
  now: number,
  seconds: number = RESET_LINK_COOLDOWN_SECONDS,
): Cooldown {
  return { key: cooldownKey(email), endsAt: now + seconds * 1000 };
}

/**
 * Whole seconds still to wait before `email` may ask again; `0` when it may.
 * Rounded up, so the label shows `1` until the very last moment and never `0`
 * while the button is still locked.
 */
export function cooldownSecondsLeft(cooldown: Cooldown | null, email: string, now: number): number {
  if (cooldown === null || cooldown.key !== cooldownKey(email)) return 0;
  return Math.max(0, Math.ceil((cooldown.endsAt - now) / 1000));
}
