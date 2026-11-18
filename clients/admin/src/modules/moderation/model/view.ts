import type { ModerationEntryDto } from '@chat/contract/api/admin';
import { matchesText, oneOf } from '@admin/shared/table/filters';
import { compareText, parseSort, sortRows } from '@admin/shared/table/sort';
import type { SortState } from '@admin/shared/table/sort';
import { conversationLabel } from './entries';
import { reviewState } from './triage';
import type { ReviewMap, ReviewState } from './triage';

export const MODERATION_SORT_KEYS = ['time', 'sender', 'conversation', 'reason', 'review'] as const;
export type ModerationSortKey = (typeof MODERATION_SORT_KEYS)[number];

export const REVIEW_FILTERS = ['pending', 'approved', 'rejected'] as const;

export const MODERATION_PARAM = { q: 'q', reason: 'reason', review: 'review', sort: 'sort' } as const;

export interface ModerationView {
  readonly q: string;
  /** Exact reason text; reasons are free text from the server, so any value is allowed. */
  readonly reason: string;
  readonly review: ReviewState | undefined;
  readonly sort: SortState<ModerationSortKey> | null;
}

export function parseModerationView(params: URLSearchParams): ModerationView {
  return {
    q: (params.get(MODERATION_PARAM.q) ?? '').trim(),
    reason: (params.get(MODERATION_PARAM.reason) ?? '').trim(),
    review: oneOf(params.get(MODERATION_PARAM.review), REVIEW_FILTERS),
    sort: parseSort(params.get(MODERATION_PARAM.sort), MODERATION_SORT_KEYS),
  };
}

export function hasModerationFilters(view: ModerationView): boolean {
  return view.q !== '' || view.reason !== '' || view.review !== undefined;
}

/** Distinct reasons among the loaded rows, alphabetical: the options of the reason filter. */
export function reasonsOf(entries: readonly ModerationEntryDto[]): readonly string[] {
  return [...new Set(entries.map((entry) => entry.reason))].sort(compareText);
}

const timeOf = (entry: ModerationEntryDto) => Date.parse(entry.retractedAt) || 0;

const RANK: Record<ReviewState, number> = { pending: 0, approved: 1, rejected: 2 };

/** Filter, then sort. The server's order (newest first) is the "no sort" state. */
export function viewEntries(
  entries: readonly ModerationEntryDto[],
  view: ModerationView,
  reviews: ReviewMap,
): readonly ModerationEntryDto[] {
  const kept = entries.filter(
    (entry) =>
      (view.reason === '' || entry.reason === view.reason) &&
      (view.review === undefined || reviewState(reviews, entry.messageId) === view.review) &&
      matchesText([entry.senderName, entry.conversationName, entry.reason, entry.body], view.q),
  );
  return sortRows(kept, view.sort, {
    time: (a, b) => timeOf(a) - timeOf(b),
    sender: (a, b) => compareText(a.senderName, b.senderName),
    conversation: (a, b) => compareText(conversationLabel(a) ?? '', conversationLabel(b) ?? ''),
    reason: (a, b) => compareText(a.reason, b.reason),
    review: (a, b) => RANK[reviewState(reviews, a.messageId)] - RANK[reviewState(reviews, b.messageId)],
  });
}

/** Other entries by the same sender among those loaded, newest first: the "history" in the details row. */
export function sameSenderEntries(
  entries: readonly ModerationEntryDto[],
  entry: ModerationEntryDto,
): readonly ModerationEntryDto[] {
  return entries
    .filter((other) => other.senderId === entry.senderId && other.messageId !== entry.messageId)
    .sort((a, b) => timeOf(b) - timeOf(a));
}
