import type { MessageKey } from '@admin/shared/i18n';

/**
 * The admin's own review of a moderation entry.
 *
 * There is no review endpoint: `GET /admin/moderation` is the whole API
 * (`services/chat/contract/api/admin.ts`). So approve and reject are a local
 * triage, kept in this browser, and the page says so. Everything here is pure;
 * the hook that persists it is `hooks/useReviews.ts`.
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
}

export type ReviewMap = Readonly<Record<string, Review>>;

export type ReviewState = 'pending' | Decision;

export function reviewState(reviews: ReviewMap, id: string): ReviewState {
  return reviews[id]?.decision ?? 'pending';
}

/** What an action replaced, per id, so it can be taken back: `null` means "had no review". */
export type Snapshot = Readonly<Record<string, Review | null>>;

export interface Applied {
  readonly next: ReviewMap;
  readonly undo: Snapshot;
}

/** Records `review` for every id. Ids already decided the same way are untouched and not in the undo. */
export function applyDecision(reviews: ReviewMap, ids: readonly string[], review: Review): Applied {
  const next: Record<string, Review> = { ...reviews };
  const undo: Record<string, Review | null> = {};
  for (const id of ids) {
    const before = reviews[id];
    if (before?.decision === review.decision && before.reason === review.reason) continue;
    undo[id] = before ?? null;
    next[id] = review;
  }
  return { next, undo };
}

/** Puts every id in the snapshot back as it was. */
export function revert(reviews: ReviewMap, undo: Snapshot): ReviewMap {
  const next: Record<string, Review> = { ...reviews };
  for (const [id, before] of Object.entries(undo)) {
    if (before === null) delete next[id];
    else next[id] = before;
  }
  return next;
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

const isDecision = (value: unknown): value is Decision => value === 'approved' || value === 'rejected';

/** Reads what `JSON.stringify(reviews)` wrote, dropping anything malformed; never throws. */
export function parseReviews(raw: string | null): ReviewMap {
  if (raw === null) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return {};
  const reviews: Record<string, Review> = {};
  for (const [id, value] of Object.entries(data)) {
    if (typeof value !== 'object' || value === null) continue;
    const { decision, reason, at } = value as Record<string, unknown>;
    if (!isDecision(decision) || typeof at !== 'string') continue;
    const knownReason = REJECT_REASONS.find((candidate) => candidate === reason);
    reviews[id] =
      decision === 'rejected' && knownReason !== undefined
        ? { decision, reason: knownReason, at }
        : { decision, at };
  }
  return reviews;
}
