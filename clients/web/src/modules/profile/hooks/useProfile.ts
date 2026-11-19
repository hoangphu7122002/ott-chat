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
