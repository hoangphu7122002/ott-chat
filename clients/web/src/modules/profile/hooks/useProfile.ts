import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrapApiResult } from '@web/api';
import { profileService } from '@web/modules/profile/services';
import { applyProfileUpdate } from '@web/modules/profile/services/profileService';
import type { ProfileDto, UpdateProfileRequest } from '@web/modules/profile/types';
import type { AvatarTarget, CoverTarget } from '@web/shared/upload';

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

/**
 * FR-3.9, D-173 — the two privacy toggles. Optimistic: the switch moves at once
 * and goes back, with an error line, if the server refuses (a toggle that lags
 * the tap reads as broken). Only the changed field is sent.
 */
export function useProfilePrivacyMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (request: Pick<UpdateProfileRequest, 'showReadReceipts' | 'showLastSeen'>) =>
      profileService.updateMe(request).then(unwrapApiResult),
    onMutate: async (request) => {
      await queryClient.cancelQueries({ queryKey: profileQueryKey });
      const previous = queryClient.getQueryData<ProfileDto>(profileQueryKey);
      queryClient.setQueryData<ProfileDto>(profileQueryKey, (current) =>
        current ? applyProfileUpdate(current, request) : current,
      );
      return { previous };
    },
    onError: (_error, _request, context) => {
      if (context?.previous) queryClient.setQueryData(profileQueryKey, context.previous);
    },
  });
}

/** The two calls `AvatarPicker` drives for your own avatar (D-122). Stateless, so one object serves every render. */
const profileAvatarTarget: AvatarTarget = {
  requestUploadUrl: (request) => profileService.getAvatarUploadUrl(request),
  setAvatar: (avatarKey) => profileService.setAvatar(avatarKey),
};

/**
 * Your own avatar, uploaded. The server turns the key into the public URL, so
 * the cache cannot be patched locally the way a rename is — it is refetched.
 */
export function useProfileAvatarUpload() {
  const queryClient = useQueryClient();
  return {
    target: profileAvatarTarget,
    refresh: () => void queryClient.invalidateQueries({ queryKey: profileQueryKey }),
  };
}

/** The two calls `CoverPicker` drives for your own cover (D-167). */
const profileCoverTarget: CoverTarget = {
  requestUploadUrl: (request) => profileService.getCoverUploadUrl(request),
  setCover: (coverKey) => profileService.setCover(coverKey),
};

/** Your own cover, uploaded: like the avatar, the server makes the URL, so the profile is refetched. */
export function useProfileCoverUpload() {
  const queryClient = useQueryClient();
  return {
    target: profileCoverTarget,
    refresh: () => void queryClient.invalidateQueries({ queryKey: profileQueryKey }),
  };
}
