import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useI18n } from '@web/shared/i18n';
import type { MessageKey } from '@web/shared/i18n';
import { Button } from '@web/shared/ui';
import type {
  AvatarFailure,
  AvatarImageDeps,
  DecodedImage,
  ImageUploadTarget,
  SubmitResult,
} from './avatarImage';
import {
  AVATAR_INPUT_TYPES,
  PREVIEW_MAX_EDGE_PX,
  checkAvatarInput,
  domImageDeps,
  renderCrop,
  submitImage,
} from './avatarImage';
import { ImageCropEditor } from './ImageCropEditor';
import { cropSpecFor, fillView } from './cropModel';
import type { CropShape, CropView } from './cropModel';
import { uploadToPresignedPost } from './uploadToPresignedPost';

/**
 * Pick → crop → resize → upload → set (D-122 avatars, D-167 covers). One flow
 * for your own avatar, a group's photo and your cover: the caller hands it the
 * two service calls as an {@link ImageUploadTarget}, the {@link CropShape} the
 * result will be drawn in, and the words for its buttons.
 *
 * It owns the file and the crop. The picture itself — before and after — is the
 * caller's, drawn from `shared/model/avatar.ts` or the cover banner like
 * everything else in the app: once the key is set the caller refetches, and the
 * new URL reaches that renderer.
 *
 * The picked file is decoded once, at {@link PREVIEW_MAX_EDGE_PX}, so the editor
 * repaints cheaply however large the photo is; "Use" decodes it again at full
 * quality to cut the file (`renderCrop`).
 */

const FAILURE_KEY: Readonly<Record<AvatarFailure, MessageKey>> = {
  wrongType: 'avatar.error.wrongType',
  inputTooLarge: 'avatar.error.inputTooLarge',
  unreadable: 'avatar.error.unreadable',
  tooLarge: 'avatar.error.tooLarge',
  expired: 'avatar.error.expired',
  network: 'avatar.error.network',
  failed: 'avatar.error.failed',
};

/** The words of one kind of picker. The failures are shared: they say "photo", which fits every kind. */
export interface ImagePickerLabels {
  /** The button that starts a pick. */
  readonly change: MessageKey;
  /** The accessible name of the file input. */
  readonly choose: MessageKey;
  readonly cropTitle: MessageKey;
  readonly use: MessageKey;
  readonly saving: MessageKey;
  readonly saved: MessageKey;
}

interface Failure {
  readonly failure: AvatarFailure;
  readonly reason?: string;
}

interface Picked {
  readonly file: File;
  /** `null` while the file is being decoded. */
  readonly photo: DecodedImage | null;
  readonly view: CropView | null;
}

export interface ImageCropPickerProps {
  readonly target: ImageUploadTarget;
  readonly shape: CropShape;
  readonly labels: ImagePickerLabels;
  /** After the key was set: refetch whatever holds the image URL. */
  readonly onSaved: () => void;
  readonly disabled?: boolean;
  /** The browser, replaceable in a test. */
  readonly imageDeps?: AvatarImageDeps;
}

export function ImageCropPicker({
  target,
  shape,
  labels,
  onSaved,
  disabled = false,
  imageDeps = domImageDeps,
}: ImageCropPickerProps) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [saved, setSaved] = useState(false);

  // The decoded bitmap holds memory until it is closed: with the pick, and on unmount.
  const held = useRef<DecodedImage | null>(null);
  // A pick that was replaced while it was still decoding must not land.
  const pickId = useRef(0);
  useEffect(
    () => () => {
      pickId.current += 1;
      held.current?.close();
      held.current = null;
    },
    [],
  );

  const reset = () => {
    pickId.current += 1;
    held.current?.close();
    held.current = null;
    setPicked(null);
    if (input.current !== null) input.current.value = '';
  };

  const onPick = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setSaved(false);
    if (file === undefined) return;
    const check = checkAvatarInput(file);
    if (!check.ok) {
      setFailure({ failure: check.failure });
      reset();
      return;
    }
    setFailure(null);
    reset();
    const mine = pickId.current;
    setPicked({ file, photo: null, view: null });
    try {
      const photo = await imageDeps.decode(file, PREVIEW_MAX_EDGE_PX);
      if (pickId.current !== mine) {
        photo.close();
        return;
      }
      if (photo.width <= 0 || photo.height <= 0) {
        photo.close();
        throw new Error('empty image');
      }
      held.current = photo;
      // A fresh pick starts filled: what the crop looked like before there was a zoom.
      setPicked({ file, photo, view: fillView(photo, cropSpecFor(shape).aspect) });
    } catch {
      if (pickId.current !== mine) return;
      setFailure({ failure: 'unreadable' });
      reset();
    }
  };

  const onUse = async () => {
    if (picked === null || picked.view === null) return;
    setSaving(true);
    setFailure(null);
    const rendered = await renderCrop(picked.file, picked.view, cropSpecFor(shape), imageDeps);
    const result: SubmitResult = rendered.ok
      ? await submitImage(rendered, target, (url, fields, blob) => uploadToPresignedPost(url, fields, blob))
      : { ok: false, failure: rendered.failure };
    setSaving(false);
    if (!result.ok) {
      // The pick stays open, so "Use" again is the retry — with a fresh upload URL.
      setFailure(result.reason === undefined ? { failure: result.failure } : result);
      return;
    }
    reset();
    setSaved(true);
    onSaved();
  };

  const failureText =
    failure === null
      ? null
      : failure.reason !== undefined
        ? t('avatar.error.failedReason', { reason: failure.reason })
        : t(FAILURE_KEY[failure.failure]);

  return (
    <div className="min-w-0 space-y-3">
      <input
        ref={input}
        type="file"
        accept={AVATAR_INPUT_TYPES.join(',')}
        aria-label={t(labels.choose)}
        className="sr-only"
        tabIndex={-1}
        disabled={disabled || saving}
        onChange={(event) => void onPick(event)}
      />

      {picked === null ? (
        <Button
          variant="secondary"
          disabled={disabled}
          onClick={() => input.current?.click()}
          className="px-4 text-accent-fg"
        >
          {t(labels.change)}
        </Button>
      ) : (
        <div className="space-y-3">
          <p className="text-sm font-medium text-text-secondary">{t(labels.cropTitle)}</p>
          {picked.photo === null || picked.view === null ? (
            <p role="status" className="text-sm text-text-secondary">
              {t('crop.loading')}
            </p>
          ) : (
            <ImageCropEditor
              photo={picked.photo}
              shape={shape}
              view={picked.view}
              disabled={saving}
              onChange={(view) => setPicked((current) => (current === null ? current : { ...current, view }))}
            />
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              disabled={saving || picked.view === null}
              onClick={() => void onUse()}
              className="px-4"
            >
              {saving ? t(labels.saving) : t(labels.use)}
            </Button>
            <Button
              variant="quiet"
              disabled={saving}
              onClick={() => {
                setFailure(null);
                reset();
              }}
              className="px-4"
            >
              {t('avatar.cancel')}
            </Button>
          </div>
        </div>
      )}

      {failureText !== null && (
        <p role="alert" className="text-sm text-danger">
          {failureText}
        </p>
      )}
      {saved && (
        <p role="status" className="text-sm text-text-secondary">
          {t(labels.saved)}
        </p>
      )}
    </div>
  );
}
