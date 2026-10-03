import { useInfiniteQuery } from '@tanstack/react-query';
import { unwrapApiResult } from '@admin/api/errors';
import { moderationService } from '@admin/modules/moderation/services/moderationService';

export const MODERATION_PAGE_SIZE = 50;

/** The moderation log, newest first, following `nextCursor` until it is `null`. */
export function useModerationQuery() {
  return useInfiniteQuery({
    queryKey: ['admin', 'moderation'] as const,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      moderationService.list({ limit: MODERATION_PAGE_SIZE, cursor: pageParam }).then(unwrapApiResult),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}
