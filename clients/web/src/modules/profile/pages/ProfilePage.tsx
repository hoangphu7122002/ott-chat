import { useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  DISPLAY_NAME_MAX,
  PasswordField,
  TextField,
  changePasswordFieldFor,
  useAuthContext,
  validateChangePasswordForm,
  validateProfileForm,
} from '@web/modules/auth';
import type { ChangePasswordField } from '@web/modules/auth';
import { avatarRulesText } from '@web/modules/profile/avatarRules';
import {
  useProfileAvatarUpload,
  useProfileQuery,
  useUpdateProfileMutation,
} from '@web/modules/profile/hooks/useProfile';
import { ConfirmDialog } from '@web/shared/feedback';
import { AvatarPicker } from '@web/shared/upload';
import { AVATAR_INPUT_MAX_BYTES, AVATAR_INPUT_TYPES } from '@web/shared/upload/avatarImage';
import type { Avatar } from '@web/shared/model/avatar';
import { AVATAR_SHAPE_CLASS, PERSON_GLYPH_PATH, personAvatar } from '@web/shared/model/avatar';
import { SegmentedControl } from '@web/shared/components/SegmentedControl';
import { LocaleSwitch, useI18n } from '@web/shared/i18n';
import { useDisplayPreferences } from '@web/shared/theme/useDisplayPreferences';
import type { FailureText } from '@web/shared/i18n';

/**
 * Thin view (ADR-007 §1): request, render, done. Profile has no client-side rule
 * to get wrong, so there is no `model/` here — `GET /me` feeds the form, `PATCH /me`
 * saves it, and TanStack Query owns the server state.
 *
 * Layout: this renders into the shell's non-chat column (T1's contract) — already
 * scrolling, already gutter-padded, already capped at `max-w-3xl` and already
 * carrying the "Profile" heading and the Sign out button in its header. So there
 * is no title, no page background and no scroll container here; a form reads
 * better than 3xl wide, hence the narrower `max-w-xl`.
 *
 * ### Three sections, each with its own explicit save (UX forms slice)
 * - **Hồ sơ** — photo and display name. The name has a Save button; the photo
 *   saves on "Use photo" (it is not a field of the name form, so Save never
 *   re-sends it). The accepted types and the size limit are written above the
 *   picker, before anyone picks.
 * - **Bảo mật** — change password, its own submit. Language is a preference,
 *   not a field, and still saves on the tap.
 * - **Vùng nguy hiểm** — what cannot be undone: removing the photo, behind a
 *   confirm dialog that names what is lost.
 *
 * An error sits under its field and focus moves to it after a failed submit;
 * a failure of the whole request shows beside the button. Buttons are never
 * `disabled` up-front and say what is happening while a request runs.
 */

/**
 * You, drawn the way everyone else on this screen's neighbours is drawn (T17).
 *
 * This page had a third private `initialsOf` and a flat `bg-accent` wash, so
 * your own face here was a different colour from your own face in the rail, in
 * your contacts and on your own messages. It is now seeded on your **user id**,
 * like every other person in the app.
 *
 * `ProfileDto.avatarUrl` is a real picture you uploaded and wins over the
 * generated fallback — but the fallback is still drawn underneath, so a URL
 * that fails to load shows your initials rather than a broken-image icon.
 *
 * Release #11 (C2, D-122): the picture is uploaded, never pasted. The old
 * "Avatar URL" box saved any URL unverified, and a third-party URL there would
 * have made every viewer's browser fetch it — handing that host the IP of
 * everyone who ever looked at you. The box is gone; `AvatarPicker` uploads to
 * this app's own `/avatars/*`, and "Remove photo" is `avatarUrl: null`.
 */
function ProfileAvatar({
  avatar,
  className,
  label,
}: {
  readonly avatar: Avatar;
  readonly className: string;
  readonly label?: string;
}) {
  return (
    <span
      {...(label === undefined ? { 'aria-hidden': true } : { 'aria-label': label })}
      className={`relative flex shrink-0 items-center justify-center overflow-hidden text-base font-semibold text-accent-contrast ${AVATAR_SHAPE_CLASS[avatar.shape]} ${className}`}
      style={{ backgroundColor: avatar.color }}
    >
      {avatar.initials ?? (
        <svg className="h-6 w-6" viewBox="0 0 24 24" fill="currentColor">
          <path d={PERSON_GLYPH_PATH} />
        </svg>
      )}
      {avatar.imageUrl !== null && (
        <img
          key={avatar.imageUrl}
          src={avatar.imageUrl}
          alt=""
          onError={(event) => {
            event.currentTarget.style.display = 'none';
          }}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
    </span>
  );
}

const sectionClass = 'space-y-4 rounded-panel border border-hairline bg-panel-bg p-4';
const sectionTitleClass = 'text-base font-semibold text-text-primary';

/** The one button weight every save on this page uses. Never `disabled`: it says what it is doing instead. */
const saveButtonClass =
  'tap-target inline-flex items-center justify-center rounded-field bg-accent px-5 text-sm font-semibold ' +
  'text-accent-contrast transition-colors hover:bg-accent-strong aria-disabled:cursor-wait aria-disabled:opacity-60 ' +
  'aria-disabled:hover:bg-accent';

export function ProfilePage() {
  const { t, text } = useI18n();
  const display = useDisplayPreferences();
  const auth = useAuthContext();
  const profile = useProfileQuery();
  const updateProfile = useUpdateProfileMutation();
  // Its own mutation, so a failed removal and a failed name save never share one error line.
  const removePhoto = useUpdateProfileMutation();
  const avatarUpload = useProfileAvatarUpload();
  const ids = useId();
  const nameId = `${ids}-name`;
  const [displayName, setDisplayName] = useState<string | null>(null);
  // Leaving the field (or a submit) is what lets its error show; after that it is live.
  const [nameRevealed, setNameRevealed] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const changing = useRef(false);
  const [passwordError, setPasswordError] = useState<FailureText | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState(false);

  if (profile.isPending) return <p className="text-sm text-text-secondary">{t('profile.loading')}</p>;

  if (profile.isError) {
    return (
      <p role="alert" className="text-sm text-danger">
        {t('profile.loadFailed')}
      </p>
    );
  }

  const value = displayName ?? profile.data.displayName;
  const nameCheck = validateProfileForm(value);
  const nameError = nameRevealed && !nameCheck.ok ? t(nameCheck.errorKey) : undefined;
  const hasPassword = auth.status === 'signedIn' ? (auth.user.hasPassword ?? true) : true;
  const hasPhoto = profile.data.avatarUrl !== null;
  // Seeded on your id, exactly like every other person in the app — not on
  // anything about this screen.
  const me = personAvatar({
    userId: profile.data.id,
    displayName: profile.data.displayName,
    avatarUrl: profile.data.avatarUrl,
  });
  const rules = avatarRulesText(AVATAR_INPUT_TYPES, AVATAR_INPUT_MAX_BYTES);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (updateProfile.isPending) return;
    if (!nameCheck.ok) {
      setNameRevealed(true);
      document.getElementById(nameId)?.focus();
      return;
    }
    // The name only. The photo saves on its own (below), the moment it is
    // uploaded, so Save never re-sends an avatar and cannot overwrite one.
    updateProfile.mutate({ displayName: nameCheck.displayName });
  };

  const passwordFieldId = (field: ChangePasswordField) => `${ids}-${field}`;
  const failedField =
    passwordError !== null && 'key' in passwordError ? changePasswordFieldFor(passwordError.key) : null;
  const passwordFieldError = (field: ChangePasswordField) =>
    passwordError !== null && failedField === field ? text(passwordError) : undefined;
  const editedPassword = () => {
    if (passwordError !== null) setPasswordError(null);
    if (passwordSuccess) setPasswordSuccess(false);
  };

  const handlePasswordSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (changing.current) return;
    setPasswordSuccess(false);
    const check = validateChangePasswordForm(currentPassword, newPassword, confirmPassword);
    if (!check.ok) {
      setPasswordError({ key: check.errorKey });
      // Focus goes to the field the error is under, so it is read where it applies.
      const field = changePasswordFieldFor(check.errorKey);
      if (field !== null) document.getElementById(passwordFieldId(field))?.focus();
      return;
    }
    setPasswordError(null);
    changing.current = true;
    setChangingPassword(true);
    void auth
      .changePassword(check.currentPassword, check.newPassword)
      .then((failure) => {
        if (failure !== null) {
          setPasswordError(failure);
          const field = 'key' in failure ? changePasswordFieldFor(failure.key) : null;
          if (field !== null) document.getElementById(passwordFieldId(field))?.focus();
          return;
        }
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setPasswordSuccess(true);
      })
      .finally(() => {
        changing.current = false;
        setChangingPassword(false);
      });
  };

  return (
    <div className="mx-auto w-full max-w-xl space-y-4">
      {/* The language of the whole app — a preference, not a field of any form
          here, so it is its own row and saves on the tap rather than on a Save.
          `/profile` is where it lives because this is the only screen that is
          about you rather than about a conversation, and it is already where
          Sign out is (T22). */}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-panel border border-hairline bg-panel-bg p-4">
        <span id="language-label" className="text-sm font-medium text-text-secondary">
          {t('settings.language')}
        </span>
        <LocaleSwitch labelledBy="language-label" />
      </div>

      {/* Colour theme and density: preferences of this device, applied the moment
          they are tapped and remembered in this browser (not on the account), so
          they sit beside Language rather than inside the profile form. */}
      <section
        aria-labelledby="appearance-label"
        className="min-w-0 space-y-3 rounded-panel border border-hairline bg-panel-bg p-4"
      >
        <h2 id="appearance-label" className="text-sm font-semibold text-text-primary">
          {t('settings.appearance')}
        </h2>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <span id="theme-label" className="text-sm font-medium text-text-secondary">
            {t('settings.theme')}
          </span>
          <SegmentedControl
            labelledBy="theme-label"
            value={display.theme}
            onChange={display.setTheme}
            options={[
              { value: 'system', label: t('settings.themeSystem') },
              { value: 'light', label: t('settings.themeLight') },
              { value: 'dark', label: t('settings.themeDark') },
            ]}
          />
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <span id="density-label" className="text-sm font-medium text-text-secondary">
            {t('settings.density')}
          </span>
          <SegmentedControl
            labelledBy="density-label"
            value={display.density}
            onChange={display.setDensity}
            options={[
              { value: 'comfy', label: t('settings.densityComfy') },
              { value: 'compact', label: t('settings.densityCompact') },
            ]}
          />
        </div>
      </section>

      {/* ── Hồ sơ ─────────────────────────────────────────────────────────── */}
      <section aria-labelledby={`${ids}-profile`} className={sectionClass}>
        <h2 id={`${ids}-profile`} tabIndex={-1} className={`${sectionTitleClass} focus:outline-none`}>
          {t('profile.section.profile')}
        </h2>

        {/* FR-1.3, D-122 — your photo. Uploaded, cropped and resized in the
            browser, and saved the moment you choose "Use photo": it is not a
            field of the form below, so Save neither needs it nor touches it. */}
        <div className="flex min-w-0 flex-wrap items-start gap-4">
          <ProfileAvatar
            avatar={me}
            className="h-avatar-lg w-avatar-lg border border-hairline"
            label={t('profile.avatarLabel')}
          />
          <div className="min-w-0 flex-1 space-y-3">
            <div className="min-w-0">
              <p className="ellipsis text-base font-semibold text-text-primary">{profile.data.displayName}</p>
              <p className="ellipsis text-sm text-text-secondary">{profile.data.email}</p>
            </div>
            {/* The constraint, before the person gets it wrong (WCAG 3.3.2). */}
            <p className="text-xs text-text-muted">
              {t('profile.avatarRules', { types: rules.types, size: rules.size })}
            </p>
            <AvatarPicker
              target={avatarUpload.target}
              shape="circle"
              onSaved={avatarUpload.refresh}
              disabled={removePhoto.isPending}
            />
          </div>
        </div>

        <form noValidate onSubmit={handleSubmit} className="space-y-4">
          <TextField
            id={`${ids}-email`}
            label={t('auth.email')}
            type="email"
            readOnly
            disabled
            value={profile.data.email}
          />

          <TextField
            id={nameId}
            label={t('profile.displayName')}
            type="text"
            required
            maxLength={DISPLAY_NAME_MAX + 10}
            autoComplete="name"
            value={value}
            onChange={(event) => {
              setDisplayName(event.target.value);
              if (updateProfile.isSuccess || updateProfile.isError) updateProfile.reset();
            }}
            onBlur={() => setNameRevealed(true)}
            error={nameError}
          />

          {nameError === undefined && updateProfile.isError && (
            <p role="alert" className="text-sm font-medium text-danger">
              {/* `updateProfile.error` is a plain `Error` from TanStack Query,
                  not an `ApiError` — its `message` is whatever `profileService`
                  threw, i.e. the server's words. Quoted, not translated. */}
              {t('profile.saveFailed', { reason: updateProfile.error.message })}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              aria-disabled={updateProfile.isPending}
              aria-busy={updateProfile.isPending}
              className={saveButtonClass}
            >
              {updateProfile.isPending ? t('profile.saving') : t('profile.save')}
            </button>
            <p role="status" className="text-sm text-text-secondary">
              {updateProfile.isSuccess ? t('profile.saved') : ''}
            </p>
          </div>
        </form>
      </section>

      {/* ── Bảo mật ───────────────────────────────────────────────────────── */}
      {/* FR-1.4 — Change password. Re-authenticates with the current password
          before updating to the new password. For accounts signed in only via
          Google (no `email` identity), hides the password fields and tells the
          user how to set an initial password via "Forgot password?". */}
      <section aria-labelledby={`${ids}-security`} className={sectionClass}>
        <h2 id={`${ids}-security`} className={sectionTitleClass}>
          {t('profile.section.security')}
        </h2>

        {hasPassword ? (
          <form noValidate onSubmit={handlePasswordSubmit} className="space-y-4">
            <h3 className="text-sm font-semibold text-text-primary">{t('profile.passwordSection')}</h3>

            <PasswordField
              id={passwordFieldId('currentPassword')}
              label={t('profile.currentPassword')}
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => {
                setCurrentPassword(event.target.value);
                editedPassword();
              }}
              error={passwordFieldError('currentPassword')}
            />

            <PasswordField
              id={passwordFieldId('newPassword')}
              label={t('profile.newPassword')}
              required
              autoComplete="new-password"
              hint={t('auth.passwordHint')}
              value={newPassword}
              onChange={(event) => {
                setNewPassword(event.target.value);
                editedPassword();
              }}
              error={passwordFieldError('newPassword')}
            />

            <PasswordField
              id={passwordFieldId('confirmPassword')}
              label={t('profile.confirmPassword')}
              required
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                editedPassword();
              }}
              error={passwordFieldError('confirmPassword')}
            />

            {/* A failure of the whole attempt (network, provider), not of one field. */}
            {passwordError !== null && failedField === null && (
              <p role="alert" className="text-sm font-medium text-danger">
                {text(passwordError)}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                aria-disabled={changingPassword}
                aria-busy={changingPassword}
                className={saveButtonClass}
              >
                {changingPassword ? t('profile.changingPassword') : t('profile.changePassword')}
              </button>
              <p role="status" className="text-sm text-text-secondary">
                {passwordSuccess ? t('profile.passwordChanged') : ''}
              </p>
            </div>
          </form>
        ) : (
          <p className="text-sm text-text-secondary">{t('profile.oauthPasswordHint')}</p>
        )}
      </section>

      {/* ── Vùng nguy hiểm ────────────────────────────────────────────────── */}
      <section
        aria-labelledby={`${ids}-danger`}
        className="space-y-3 rounded-panel border border-danger bg-panel-bg p-4"
      >
        <h2 id={`${ids}-danger`} className="text-base font-semibold text-danger">
          {t('profile.section.danger')}
        </h2>
        {hasPhoto ? (
          <>
            <p className="text-sm text-text-secondary">{t('profile.removePhotoHint')}</p>
            <button
              type="button"
              disabled={removePhoto.isPending}
              onClick={() => {
                removePhoto.reset();
                setConfirmingRemove(true);
              }}
              className="tap-target inline-flex items-center justify-center rounded-field border border-danger px-4 text-sm font-semibold text-danger transition-colors hover:bg-surface-hover disabled:opacity-50"
            >
              {t('avatar.remove')}
            </button>
          </>
        ) : (
          <p className="text-sm text-text-muted">{t('profile.noPhotoYet')}</p>
        )}
      </section>

      {/* Removing the photo cannot be undone from here, so it asks — and the
          button says what it does, not "OK". */}
      {confirmingRemove && (
        <ConfirmDialog
          title={t('profile.removePhotoConfirmTitle')}
          body={t('profile.removePhotoConfirmBody')}
          confirmLabel={t('avatar.remove')}
          cancelLabel={t('people.dialogCancel')}
          fallbackFocus={() => document.getElementById(`${ids}-profile`)}
          pending={removePhoto.isPending}
          error={removePhoto.isError ? t('avatar.removeFailed', { reason: removePhoto.error.message }) : null}
          onConfirm={() =>
            removePhoto.mutate({ avatarUrl: null }, { onSuccess: () => setConfirmingRemove(false) })
          }
          onCancel={() => setConfirmingRemove(false)}
        />
      )}
    </div>
  );
}
