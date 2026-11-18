import type { MessageKey } from '@admin/shared/i18n';

/**
 * The admin's review of a moderation entry (FR-7.3, D-152): a verdict the server
 * keeps (`PUT /admin/moderation/:messageId/review`) and sends back with the log,
 * so it is the same on every device. Approve means "the removal was right"; reject
 * means it was not, with a reason, and the reason `wrongRetraction` also restores
 * the message in its conversation. Everything here is pure; the optimistic cache
 * update is `model/entries.ts`, the request is `hooks/useModeration.ts`.
 */

export type Decision = 'approved' | 'rejected';

/** Why an entry was rejected (the retraction is doubted). The `id` is also the tail of its i18n key. */
export const REJECT_REASONS = ['wrongRetraction', 'needsReview', 'wrongReason', 'other'] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

export const REJECT_REASON_LABEL_KEYS = {
  wrongRetraction: 'moderation.reject.wrongRetraction',
  needsReview: 'moderation.reject.needsReview',
  wrongReason: 'moderation.reject.wrongReason',
  other: 'moderation.reject.other',
} as const satisfies Record<RejectReason, MessageKey>;

export interface Review {
  readonly decision: Decision;
  /** Only on a rejection. */
  readonly reason?: RejectReason;
  /** ISO time of the decision. */
  readonly at: string;
  /** Whether the message is back in its conversation after this decision. */
  readonly restored: boolean;
}

/** The reason that brings the message back: "Removed by mistake: the message was fine". */
export const RESTORING_REASON: RejectReason = 'wrongRetraction';

export const restoresMessage = (review: Pick<Review, 'decision' | 'reason'>): boolean =>
  review.decision === 'rejected' && review.reason === RESTORING_REASON;

export type ReviewMap = Readonly<Record<string, Review>>;

export type ReviewState = 'pending' | Decision;

export function reviewState(reviews: ReviewMap, id: string): ReviewState {
  return reviews[id]?.decision ?? 'pending';
}

/** What an action replaced, per id, so it can be taken back: `null` means "had no review". */
export type Snapshot = Readonly<Record<string, Review | null>>;

/**
 * The entries `review` would change (an id already decided the same way is not
 * one), and what each had, so the action can be taken back: `null` means "had no
 * review".
 */
export function planDecision(
  reviews: ReviewMap,
  ids: readonly string[],
  review: Pick<Review, 'decision' | 'reason'>,
): { readonly changed: readonly string[]; readonly undo: Snapshot } {
  const changed: string[] = [];
  const undo: Record<string, Review | null> = {};
  for (const id of ids) {
    const before = reviews[id];
    if (before?.decision === review.decision && before.reason === review.reason) continue;
    changed.push(id);
    undo[id] = before ?? null;
  }
  return { changed, undo };
}

/**
 * Where "auto-advance" lands after deciding `current`: the first entry after it
 * (in the order on screen) that is still pending and is not itself being decided
 * now. Falls back to the nearest earlier one, then to `null` (nothing left).
 */
export function nextPendingId(
  orderedIds: readonly string[],
  reviews: ReviewMap,
  current: string | null,
  deciding: ReadonlySet<string>,
): string | null {
  const open = (id: string) => reviewState(reviews, id) === 'pending' && !deciding.has(id);
  const from = current === null ? -1 : orderedIds.indexOf(current);
  for (let i = from + 1; i < orderedIds.length; i += 1) {
    const id = orderedIds[i];
    if (id !== undefined && open(id)) return id;
  }
  for (let i = Math.min(from, orderedIds.length) - 1; i >= 0; i -= 1) {
    const id = orderedIds[i];
    if (id !== undefined && open(id)) return id;
  }
  return null;
}

/** The neighbour of `current` in `orderedIds` (`+1` next, `-1` previous), clamped at the ends; the first entry when none is current. */
export function stepId(orderedIds: readonly string[], current: string | null, step: 1 | -1): string | null {
  if (orderedIds.length === 0) return null;
  const at = current === null ? -1 : orderedIds.indexOf(current);
  if (at < 0) return orderedIds[step === 1 ? 0 : orderedIds.length - 1] ?? null;
  return orderedIds[Math.min(Math.max(at + step, 0), orderedIds.length - 1)] ?? null;
}
