import type { AvatarShape } from '@web/shared/model/avatar';
import type { AvatarImageDeps, AvatarTarget, CoverTarget } from './avatarImage';
import { avatarUploadTarget, coverUploadTarget } from './avatarImage';
import { ImageCropPicker } from './ImageCropPicker';
import type { ImagePickerLabels } from './ImageCropPicker';

/**
 * The avatar picker and the cover picker: `ImageCropPicker` with the words and
 * the shape of each (D-122, D-166). Everything that matters — decoding, the
 * crop editor, resizing, uploading — is in `ImageCropPicker`.
 */

const AVATAR_LABELS: ImagePickerLabels = {
  change: 'avatar.change',
  choose: 'avatar.choose',
  cropTitle: 'avatar.cropTitle',
  use: 'avatar.use',
  saving: 'avatar.saving',
  saved: 'avatar.saved',
};

export interface AvatarPickerProps {
  readonly target: AvatarTarget;
  /** Circle for a person, soft square for a group — the crop frame is the shape it will be drawn in. */
  readonly shape: AvatarShape;
  /** After `setAvatar` succeeded: refetch whatever holds the avatar URL. */
  readonly onSaved: () => void;
  readonly disabled?: boolean;
  readonly imageDeps?: AvatarImageDeps;
}

export function AvatarPicker({ target, shape, onSaved, disabled, imageDeps }: AvatarPickerProps) {
  return (
    <ImageCropPicker
      target={avatarUploadTarget(target)}
      shape={shape}
      labels={AVATAR_LABELS}
      onSaved={onSaved}
      {...(disabled !== undefined && { disabled })}
      {...(imageDeps !== undefined && { imageDeps })}
    />
  );
}

export interface CoverPickerProps {
  readonly target: CoverTarget;
  /** Whether there is a cover to change: the button says "Add cover" until there is. */
  readonly hasCover: boolean;
  /** After `setCover` succeeded: refetch the profile. */
  readonly onSaved: () => void;
  readonly disabled?: boolean;
  readonly imageDeps?: AvatarImageDeps;
}

export function CoverPicker({ target, hasCover, onSaved, disabled, imageDeps }: CoverPickerProps) {
  const labels: ImagePickerLabels = {
    change: hasCover ? 'cover.change' : 'cover.add',
    choose: 'cover.choose',
    cropTitle: 'cover.cropTitle',
    use: 'cover.use',
    saving: 'cover.saving',
    saved: 'cover.saved',
  };
  return (
    <ImageCropPicker
      target={coverUploadTarget(target)}
      shape="banner"
      labels={labels}
      onSaved={onSaved}
      {...(disabled !== undefined && { disabled })}
      {...(imageDeps !== undefined && { imageDeps })}
    />
  );
}
