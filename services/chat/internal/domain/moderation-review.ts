import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';

/**
 * D-152 — an admin's verdict on a message moderation retracted (FR-7.3).
 *
 * `approved`: the removal was right; the message stays retracted.
 * `rejected`: the removal is doubted, with one of `REJECT_REASONS`.
 * `pending`: the reviewer withdraws an earlier verdict (the client's "undo").
 *
 * The lists live here, not in a CHECK constraint (D-105).
 */
export const REVIEW_DECISIONS = ['approved', 'rejected', 'pending'] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

/** Why a removal is doubted. The ids are the admin client's, and the tail of its i18n keys. */
export const REJECT_REASONS = ['wrongRetraction', 'needsReview', 'wrongReason', 'other'] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

export type ReviewVerdict =
  | { readonly decision: 'approved' }
  | { readonly decision: 'pending' }
  | { readonly decision: 'rejected'; readonly reason: RejectReason };

const isDecision = (value: string): value is ReviewDecision =>
  (REVIEW_DECISIONS as readonly string[]).includes(value);
export const isRejectReason = (value: string): value is RejectReason =>
  (REJECT_REASONS as readonly string[]).includes(value);

/** A rejection owes a reason; an approval or a withdrawal must not carry one. */
export const parseReviewVerdict = (decision: string, reason?: string): Result<ReviewVerdict, AppError> => {
  if (!isDecision(decision)) return err(invalid('`decision` must be approved, rejected or pending'));
  if (decision !== 'rejected') {
    return reason === undefined ? ok({ decision }) : err(invalid('only a rejection takes a reason'));
  }
  if (reason === undefined) return err(invalid('a rejection must say why'));
  if (!isRejectReason(reason)) return err(invalid('`reason` is not a known rejection reason'));
  return ok({ decision, reason });
};

/**
 * Only "the message was fine" brings the message back. The other reasons doubt
 * the removal's wording or ask for a second look — none of them says the words
 * are acceptable, so none of them may undo a retraction.
 */
export const restoresMessage = (verdict: ReviewVerdict): boolean =>
  verdict.decision === 'rejected' && verdict.reason === 'wrongRetraction';

export const sameVerdict = (a: ReviewVerdict, b: ReviewVerdict): boolean =>
  a.decision === b.decision &&
  (a.decision !== 'rejected' || (b.decision === 'rejected' && a.reason === b.reason));

/** FR-7.2's retraction, as opposed to a sender's own (FR-5.6): no retractor, and a reason. */
export const isModerationRetraction = (m: {
  readonly retractedAt: Date | null;
  readonly retractedBy: string | null;
  readonly retractedReason: string | null;
}): boolean => m.retractedAt !== null && m.retractedBy === null && m.retractedReason !== null;

/** What recording a verdict does to the message row: decided by the use case, carried out with the record. */
export type ReviewEffect = 'none' | 'restore' | 'retract';
