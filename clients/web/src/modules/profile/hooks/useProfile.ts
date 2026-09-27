import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrapApiResult } from '@web/api';
import { profileService } from '@web/modules/profile/services';
import { applyProfileUpdate } from '@web/modules/profile/services/profileService';
import type { ProfileDto, UpdateProfileRequest } from '@web/modules/profile/types';

/** Server state the app goes and asks for (ADR-007 §5) — one key, this screen's whole cache. */
export const profileQueryKey = ['profile', 'me'] as const;

export function useProfileQuery() {
  return useQuery({
    queryKey: profileQueryKey,
    queryFn: () => profileService.getMe().then(unwrapApiResult),
  });
}

export function useUpdateProfileMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (request: UpdateProfileRequest) => profileService.updateMe(request).then(unwrapApiResult),
    onSuccess: (_data, request) => {
      queryClient.setQueryData<ProfileDto>(profileQueryKey, (current) =>
        current ? applyProfileUpdate(current, request) : current,
      );
    },
  });
}
