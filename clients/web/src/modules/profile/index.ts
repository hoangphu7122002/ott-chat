export {
  useProfileQuery,
  useUpdateProfileMutation,
  useProfileAvatarUpload,
  profileQueryKey,
} from '@web/modules/profile/hooks/useProfile';
export { profileService } from '@web/modules/profile/services';
export type { ProfileService } from '@web/modules/profile/services';
export type {
  ProfileDto,
  UpdateProfileRequest,
  ProfileAvatarUploadUrlRequest,
  AvatarUploadUrlResponse,
} from '@web/modules/profile/types';
