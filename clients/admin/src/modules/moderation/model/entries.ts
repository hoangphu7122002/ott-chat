import type { InfiniteData } from '@tanstack/react-query';
import type {
  ModerationEntryDto,
  ModerationPageDto,
  ModerationReviewDto,
  ModerationReviewRequest,
} from '@chat/contract/api/admin';
import { restoresMessage } from '@admin/modules/moderation/model/triage';
import type { Review, ReviewMap } from '@admin/modules/moderation/model/triage';

/** First occurrence wins, as for the accounts list. */
export function flattenModerationPages(pages: readonly ModerationPageDto[]): readonly ModerationEntryDto[] {
  const seen = new Set<string>();
  const rows: ModerationEntryDto[] = [];
  for (const page of pages) {
    for (const item of page.items) {
      if (seen.has(item.messageId)) continue;
      seen.add(item.messageId);
      rows.push(item);
    }
  }
  return rows;
}

/** Longer than this (or with more than three lines) the text is clamped until expanded. */
export const CLAMP_CHARS = 160;
const CLAMP_LINES = 3;

export function isLongText(body: string | null): boolean {
  if (body === null) return false;
  return body.length > CLAMP_CHARS || body.split('\n').length > CLAMP_LINES;
}

/** The group's name, or `null` for a direct conversation (the caller supplies the words). */
export function conversationLabel(entry: Pick<ModerationEntryDto, 'conversationName'>): string | null {
  const name = entry.conversationName?.trim() ?? '';
  return name.length > 0 ? name : null;
}

const reviewOf = (dto: ModerationReviewDto): Review => ({
  decision: dto.decision,
  ...(dto.reason === null ? {} : { reason: dto.reason }),
  at: dto.decidedAt,
  restored: dto.restored,
});

/** The server's reviews of the loaded entries, by message id. */
export function reviewsOf(entries: readonly ModerationEntryDto[]): ReviewMap {
  const reviews: Record<string, Review> = {};
  for (const entry of entries) {
    if (entry.review !== null) reviews[entry.messageId] = reviewOf(entry.review);
  }
  return reviews;
}

/** What to send for `review`; `null` withdraws the earlier review (the undo of a first decision). */
export function toReviewRequest(review: Pick<Review, 'decision' | 'reason'> | null): ModerationReviewRequest {
  if (review === null) return { decision: 'pending' };
  return review.decision === 'rejected' && review.reason !== undefined
    ? { decision: 'rejected', reason: review.reason }
    : { decision: review.decision };
}

/**
 * The review as the optimistic update shows it, before the server has answered.
 * The reviewer is not known to the page (nothing displays it); the server's
 * answer replaces this whole value.
 */
export function optimisticReview(
  review: Pick<Review, 'decision' | 'reason'>,
  now: Date,
): ModerationReviewDto {
  return {
    decision: review.decision,
    reason: review.reason ?? null,
    reviewerId: '',
    decidedAt: now.toISOString(),
    restored: restoresMessage(review),
  };
}

/** The cache with one entry's review replaced (`null` clears it). Every other entry is the same object. */
export function withReview(
  data: InfiniteData<ModerationPageDto, string | undefined>,
  messageId: string,
  review: ModerationReviewDto | null,
): InfiniteData<ModerationPageDto, string | undefined> {
  return {
    ...data,
    pages: data.pages.map((page) =>
      page.items.some((item) => item.messageId === messageId)
        ? {
            ...page,
            items: page.items.map((item) => (item.messageId === messageId ? { ...item, review } : item)),
          }
        : page,
    ),
  };
}
