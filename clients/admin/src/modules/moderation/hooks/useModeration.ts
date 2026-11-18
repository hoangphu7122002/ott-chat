import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { InfiniteData } from '@tanstack/react-query';
import type { ModerationPageDto, ModerationReviewDto } from '@chat/contract/api/admin';
import { unwrapApiResult } from '@admin/api/errors';
import { optimisticReview, toReviewRequest, withReview } from '@admin/modules/moderation/model/entries';
import type { Review } from '@admin/modules/moderation/model/triage';
import { moderationService } from '@admin/modules/moderation/services/moderationService';

export const MODERATION_PAGE_SIZE = 50;

const MODERATION_KEY = ['admin', 'moderation'] as const;
type ModerationData = InfiniteData<ModerationPageDto, string | undefined>;

/** The moderation log, newest first, following `nextCursor` until it is `null`. */
export function useModerationQuery() {
  return useInfiniteQuery({
    queryKey: MODERATION_KEY,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      moderationService.list({ limit: MODERATION_PAGE_SIZE, cursor: pageParam }).then(unwrapApiResult),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export interface ReviewVars {
  readonly messageId: string;
  /** The verdict to record; `null` withdraws the earlier one. */
  readonly review: Pick<Review, 'decision' | 'reason'> | null;
  /** What the entry had, to put back if the server refuses. */
  readonly before: ModerationReviewDto | null;
}

/**
 * One review (FR-7.3, D-152), shown at once and settled by the server's answer.
 *
 * `onMutate` writes the verdict into the cached page so the row changes before
 * the request returns; `onError` writes back **only that entry's** previous
 * review — a batch is several of these in flight, and rolling back a whole
 * snapshot would undo the ones that succeeded. `onSuccess` replaces the guess
 * with the server's review. Nothing is refetched: a restored message stays in
 * the log, so the list does not change under the reviewer.
 */
export function useReviewMutation() {
  const queryClient = useQueryClient();
  const patch = (messageId: string, review: ModerationReviewDto | null) =>
    queryClient.setQueryData<ModerationData>(MODERATION_KEY, (data) =>
      data === undefined ? data : withReview(data, messageId, review),
    );

  return useMutation({
    mutationFn: (vars: ReviewVars) =>
      moderationService.review(vars.messageId, toReviewRequest(vars.review)).then(unwrapApiResult),
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: MODERATION_KEY });
      patch(vars.messageId, vars.review === null ? null : optimisticReview(vars.review, new Date()));
    },
    onError: (_error, vars) => patch(vars.messageId, vars.before),
    onSuccess: (result) => patch(result.messageId, result.review),
  });
}
