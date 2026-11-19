/**
 * Whether a profile has a cover to draw (D-167), and its URL. The one place
 * that turns what identity sent into a yes or a no, so the banner, the "Add
 * cover or Change cover" button and "Remove cover" cannot disagree about it.
 *
 * `undefined` is a real case, not a type-system formality: the profile query is
 * persisted to the browser, so a profile cached before covers existed has no
 * `coverUrl` at all until it refetches. A blank string is treated as none, the
 * same as `personAvatar` trims `avatarUrl`.
 *
 * Pure (ADR-007 §1): no React, no DOM.
 */
export function coverPresence(coverUrl: string | null | undefined): string | null {
  const trimmed = coverUrl?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : null;
}
