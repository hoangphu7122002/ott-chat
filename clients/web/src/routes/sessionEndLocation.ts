/**
 * Where the address bar goes when a session ends in this tab — sign-out, or
 * another user signing in here (D-119, Q-8): `/`, or `null` when it is
 * already there.
 *
 * The URL of the ended session is the previous user's — `/c/<their
 * conversation>` — and left in place it is what the next user signs in to:
 * a refusal as their first screen, and someone else's conversation id in the
 * address bar. It is called only when a session *ended*, never on arriving
 * signed out, so a link followed by a signed-out user still opens after they
 * sign in (W-11).
 */
export function locationAfterSessionEnd(href: string): string | null {
  return href === '/' ? null : '/';
}
