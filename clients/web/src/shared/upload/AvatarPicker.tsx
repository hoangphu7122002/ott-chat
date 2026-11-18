import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent, PointerEvent } from 'react';
import { useI18n } from '@web/shared/i18n';
import type { MessageKey } from '@web/shared/i18n';
import type { AvatarShape } from '@web/shared/model/avatar';
import { AVATAR_SHAPE_CLASS } from '@web/shared/model/avatar';
import type { AvatarFailure, AvatarTarget, Pan, SubmitResult } from './avatarImage';
import {
  AVATAR_INPUT_TYPES,
  CENTRED,
  checkAvatarInput,
  panByDrag,
  renderAvatar,
  submitAvatar,
} from './avatarImage';
import { uploadToPresignedPost } from './uploadToPresignedPost';

/**
 * Pick → crop square → resize → upload → set (D-122, release #11 C2). One
 * component for your own profile and for a group: the caller hands it the two
 * service calls as an {@link AvatarTarget}, and everything between them is
 * `avatarImage.ts`.
 *
 * It draws the crop preview only. The avatar itself — before and after — is
 * the caller's, drawn from `shared/model/avatar.ts` like every other avatar in
 * the app: once `setAvatar` succeeds the caller refetches, and the new URL
 * reaches that one renderer as `imageUrl`.
 *
 * The preview is a plain `<img>` with `object-fit: cover` and an
 * `object-position` of `pan` — which is exactly the square `squareCrop` cuts,
 * so what you see is what is uploaded.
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

interface Failure {
  readonly failure: AvatarFailure;
  readonly reason?: string;
}

interface Picked {
  readonly file: File;
  readonly url: string;
  readonly natural: { readonly width: number; readonly height: number } | null;
  readonly pan: Pan;
}

/** One arrow-key press moves the square a twentieth of its free range. */
const KEY_STEP = 0.05;

const KEY_PAN: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-KEY_STEP, 0],
  ArrowRight: [KEY_STEP, 0],
  ArrowUp: [0, -KEY_STEP],
  ArrowDown: [0, KEY_STEP],
};

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

export interface AvatarPickerProps {
  readonly target: AvatarTarget;
  /** Circle for a person, soft square for a group — the crop preview is the shape it will be drawn in. */
  readonly shape: AvatarShape;
  /** After `setAvatar` succeeded: refetch whatever holds the avatar URL. */
  readonly onSaved: () => void;
  readonly disabled?: boolean;
}

export function AvatarPicker({ target, shape, onSaved, disabled = false }: AvatarPickerProps) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [saved, setSaved] = useState(false);

  // The object URL is the preview's only handle on the file; it is released
  // with the pick, and on unmount if a pick is still open.
  const objectUrl = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (objectUrl.current !== null) URL.revokeObjectURL(objectUrl.current);
    },
    [],
  );

  const reset = () => {
    if (objectUrl.current !== null) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = null;
    setPicked(null);
    if (input.current !== null) input.current.value = '';
  };

  const onPick = (event: ChangeEvent<HTMLInputElement>) => {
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
    objectUrl.current = URL.createObjectURL(file);
    setPicked({ file, url: objectUrl.current, natural: null, pan: CENTRED });
  };

  const movePan = (update: (pan: Pan, natural: NonNullable<Picked['natural']>) => Pan) => {
    setPicked((current) =>
      current === null || current.natural === null
        ? current
        : { ...current, pan: update(current.pan, current.natural) },
    );
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (saving) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    const size = view.current?.getBoundingClientRect().width ?? 0;
    if (from === null || size <= 0) return;
    const dx = event.clientX - from.x;
    const dy = event.clientY - from.y;
    drag.current = { x: event.clientX, y: event.clientY };
    movePan((pan, natural) => panByDrag(pan, dx, dy, natural, size));
  };

  const onPointerUp = () => {
    drag.current = null;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = KEY_PAN[event.key];
    if (step === undefined || saving) return;
    event.preventDefault();
    movePan((pan) => ({ x: clamp01(pan.x + step[0]), y: clamp01(pan.y + step[1]) }));
  };

  const onUse = async () => {
    if (picked === null) return;
    setSaving(true);
    setFailure(null);
    const rendered = await renderAvatar(picked.file, picked.pan);
    const result: SubmitResult = rendered.ok
      ? await submitAvatar(rendered, target, (url, fields, blob) => uploadToPresignedPost(url, fields, blob))
      : { ok: false, failure: rendered.failure };
    setSaving(false);
    if (!result.ok) {
      // The pick stays open, so "Use photo" again is the retry — with a fresh upload URL.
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
        aria-label={t('avatar.choose')}
        className="sr-only"
        tabIndex={-1}
        disabled={disabled || saving}
        onChange={onPick}
      />

      {picked === null ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => input.current?.click()}
          className="tap-target inline-flex items-center justify-center rounded-field border border-hairline px-4 text-sm font-semibold text-accent-fg transition-colors hover:bg-accent-soft disabled:opacity-50"
        >
          {t('avatar.change')}
        </button>
      ) : (
        <div className="space-y-3">
          <p className="text-sm font-medium text-text-secondary">{t('avatar.cropTitle')}</p>
          <div
            ref={view}
            role="img"
            aria-label={t('avatar.cropArea')}
            tabIndex={0}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onKeyDown={onKeyDown}
            className={`relative aspect-square w-48 max-w-full cursor-grab touch-none overflow-hidden border border-hairline bg-surface-hover select-none active:cursor-grabbing ${AVATAR_SHAPE_CLASS[shape]}`}
          >
            <img
              src={picked.url}
              alt=""
              draggable={false}
              onLoad={(event) => {
                const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
                setPicked((current) =>
                  current === null ? current : { ...current, natural: { width, height } },
                );
              }}
              onError={() => {
                setFailure({ failure: 'unreadable' });
                reset();
              }}
              className="pointer-events-none h-full w-full object-cover"
              style={{ objectPosition: `${picked.pan.x * 100}% ${picked.pan.y * 100}%` }}
            />
          </div>
          <p className="text-xs text-text-muted">{t('avatar.cropHint')}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={saving || picked.natural === null}
              onClick={() => void onUse()}
              className="tap-target inline-flex items-center justify-center rounded-field bg-accent px-4 text-sm font-semibold text-accent-contrast transition-colors hover:bg-accent-strong disabled:opacity-50"
            >
              {saving ? t('avatar.saving') : t('avatar.use')}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setFailure(null);
                reset();
              }}
              className="tap-target inline-flex items-center justify-center rounded-field px-4 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-hover disabled:opacity-50"
            >
              {t('avatar.cancel')}
            </button>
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
          {t('avatar.saved')}
        </p>
      )}
    </div>
  );
}
