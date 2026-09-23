import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiError } from '@web/api';
import { profileService } from '@web/modules/profile/services';
import type { ProfileDto, UpdateProfileRequest } from '@web/modules/profile/types';

/** Server state the app goes and asks for (ADR-007 §5) — one key, this screen's whole cache. */
export const profileQueryKey = ['profile', 'me'] as const;

/**
 * `ApiResult` (`httpClient.ts`) is the honest shape for a service call — a failure
 * is a value, not an exception. TanStack Query's model is the opposite: it wants a
 * query/mutation function to throw so `isError`/`error` populate. This is the one
 * place that bridges the two, so a hook consumer gets ordinary Query ergonomics.
 */
function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: ApiError }): T {
  if (!result.ok) throw result.error;
  return result.value;
}

export function useProfileQuery() {
  return useQuery({
    queryKey: profileQueryKey,
    queryFn: () => profileService.getMe().then(unwrap),
  });
}

export function useUpdateProfileMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (request: UpdateProfileRequest) => profileService.updateMe(request).then(unwrap),
    onSuccess: (_data, request) => {
      queryClient.setQueryData<ProfileDto>(profileQueryKey, (current) =>
        current ? { ...current, displayName: request.displayName } : current,
      );
    },
  });
}
