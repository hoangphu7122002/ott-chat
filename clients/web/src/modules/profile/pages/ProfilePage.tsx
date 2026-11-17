import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  DISPLAY_NAME_MAX,
  PASSWORD_MIN_LENGTH,
  useAuthContext,
  validateChangePasswordForm,
  validateProfileForm,
} from '@web/modules/auth';
import {
  useProfileAvatarUpload,
  useProfileQuery,
  useUpdateProfileMutation,
} from '@web/modules/profile/hooks/useProfile';
import { AvatarPicker } from '@web/shared/upload';
import type { Avatar } from '@web/shared/model/avatar';
import { AVATAR_SHAPE_CLASS, PERSON_GLYPH_PATH, personAvatar } from '@web/shared/model/avatar';
import { SegmentedControl } from '@web/shared/components/SegmentedControl';
import { LocaleSwitch, useI18n } from '@web/shared/i18n';
import { useDisplayPreferences } from '@web/shared/theme/useDisplayPreferences';
import type { FailureText, MessageKey } from '@web/shared/i18n';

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

const fieldClass =
  'mt-1.5 block h-tap w-full rounded-field border border-hairline bg-panel-bg px-4 text-sm ' +
  'text-text-primary placeholder:text-text-muted';

export function ProfilePage() {
  const { t, text } = useI18n();
  const display = useDisplayPreferences();
  const auth = useAuthContext();
  const profile = useProfileQuery();
  const updateProfile = useUpdateProfileMutation();
  // Its own mutation, so a failed removal and a failed name save never share one error line.
  const removePhoto = useUpdateProfileMutation();
  const avatarUpload = useProfileAvatarUpload();
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<MessageKey | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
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
  const hasPassword = auth.status === 'signedIn' ? (auth.user.hasPassword ?? true) : true;
  // Seeded on your id, exactly like every other person in the app — not on
  // anything about this screen.
  const me = personAvatar({
    userId: profile.data.id,
    displayName: profile.data.displayName,
    avatarUrl: profile.data.avatarUrl,
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const check = validateProfileForm(value);
    if (!check.ok) {
      setValidationError(check.errorKey);
      return;
    }
    setValidationError(null);
    // The name only. The photo saves on its own (below), the moment it is
    // uploaded, so Save never re-sends an avatar and cannot overwrite one.
    updateProfile.mutate({ displayName: check.displayName });
  };

  const handlePasswordSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPasswordSuccess(false);
    const check = validateChangePasswordForm(currentPassword, newPassword, confirmPassword);
    if (!check.ok) {
      setPasswordError({ key: check.errorKey });
      return;
    }
    setPasswordError(null);
    setChangingPassword(true);
    void auth
      .changePassword(check.currentPassword, check.newPassword)
      .then((failure) => {
        if (failure !== null) {
          setPasswordError(failure);
          return;
        }
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setPasswordSuccess(true);
      })
      .finally(() => setChangingPassword(false));
  };

  return (
    <div className="mx-auto w-full max-w-xl space-y-4">
      {/* The language of the whole app — a preference, not a field of this
          form, so it is its own row and saves on the tap rather than on Save.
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

      {/* Who you are, before the form that changes it. */}
      <div className="flex min-w-0 items-center gap-3 rounded-panel border border-hairline bg-panel-bg p-4">
        <ProfileAvatar avatar={me} className="h-avatar-lg w-avatar-lg" />

        <div className="min-w-0">
          <p className="ellipsis text-base font-semibold text-text-primary">{profile.data.displayName}</p>
          <p className="ellipsis text-sm text-text-secondary">{profile.data.email}</p>
        </div>
      </div>

      {/* FR-1.3, D-122 — your photo. Uploaded, cropped and resized in the
          browser, and saved the moment you choose "Use photo": it is not a
          field of the form below, so Save neither needs it nor touches it. */}
      <div className="flex min-w-0 flex-wrap items-start gap-4 rounded-panel border border-hairline bg-panel-bg p-4">
        <ProfileAvatar
          avatar={me}
          className="h-avatar-lg w-avatar-lg border border-hairline"
          label={t('profile.avatarLabel')}
        />
        <div className="min-w-0 flex-1 space-y-3">
          <AvatarPicker
            target={avatarUpload.target}
            shape="circle"
            onSaved={avatarUpload.refresh}
            disabled={removePhoto.isPending}
          />
          {profile.data.avatarUrl !== null && (
            <button
              type="button"
              disabled={removePhoto.isPending}
              onClick={() => removePhoto.mutate({ avatarUrl: null })}
              className="tap-target inline-flex items-center justify-center rounded-field px-4 text-sm font-medium text-danger transition-colors hover:bg-surface-hover disabled:opacity-50"
            >
              {removePhoto.isPending ? t('avatar.removing') : t('avatar.remove')}
            </button>
          )}
          {removePhoto.isError && (
            <p role="alert" className="text-sm text-danger">
              {t('avatar.removeFailed', { reason: removePhoto.error.message })}
            </p>
          )}
        </div>
      </div>

      <form
        noValidate
        onSubmit={handleSubmit}
        className="space-y-4 rounded-panel border border-hairline bg-panel-bg p-4"
      >
        <label className="block text-sm font-medium text-text-secondary">
          {t('auth.email')}
          <input
            type="email"
            readOnly
            disabled
            value={profile.data.email}
            className={`${fieldClass} bg-surface-hover text-text-muted`}
          />
        </label>

        <label className="block text-sm font-medium text-text-secondary">
          {t('profile.displayName')}
          <input
            type="text"
            required
            maxLength={DISPLAY_NAME_MAX + 10}
            value={value}
            onChange={(event) => {
              setDisplayName(event.target.value);
              if (validationError !== null) setValidationError(null);
            }}
            className={fieldClass}
          />
        </label>

        {validationError !== null && (
          <p role="alert" className="text-sm text-danger">
            {t(validationError)}
          </p>
        )}

        {validationError === null && updateProfile.isError && (
          <p role="alert" className="text-sm text-danger">
            {/* `updateProfile.error` is a plain `Error` from TanStack Query,
                not an `ApiError` — its `message` is whatever `profileService`
                threw, i.e. the server's words. Quoted, not translated. */}
            {t('profile.saveFailed', { reason: updateProfile.error.message })}
          </p>
        )}

        <button
          type="submit"
          disabled={updateProfile.isPending}
          className="tap-target inline-flex items-center justify-center rounded-field bg-accent px-5 text-sm font-semibold text-accent-contrast transition-colors hover:bg-accent-strong disabled:opacity-50"
        >
          {updateProfile.isPending ? t('profile.saving') : t('profile.save')}
        </button>
      </form>

      {/* FR-1.4 — Change password. Re-authenticates with the current password
          before updating to the new password. For accounts signed in only via
          Google (no `email` identity), hides the password fields and tells the
          user how to set an initial password via "Forgot password?". */}
      {hasPassword ? (
        <form
          noValidate
          onSubmit={handlePasswordSubmit}
          className="space-y-4 rounded-panel border border-hairline bg-panel-bg p-4"
        >
          <h2 className="text-base font-semibold text-text-primary">{t('profile.passwordSection')}</h2>

          <label className="block text-sm font-medium text-text-secondary">
            {t('profile.currentPassword')}
            <input
              type="password"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => {
                setCurrentPassword(event.target.value);
                if (passwordError !== null) setPasswordError(null);
                if (passwordSuccess) setPasswordSuccess(false);
              }}
              className={fieldClass}
            />
          </label>

          <label className="block text-sm font-medium text-text-secondary">
            {t('profile.newPassword')}
            <input
              type="password"
              required
              minLength={PASSWORD_MIN_LENGTH}
              autoComplete="new-password"
              value={newPassword}
              onChange={(event) => {
                setNewPassword(event.target.value);
                if (passwordError !== null) setPasswordError(null);
                if (passwordSuccess) setPasswordSuccess(false);
              }}
              className={fieldClass}
            />
          </label>

          <label className="block text-sm font-medium text-text-secondary">
            {t('profile.confirmPassword')}
            <input
              type="password"
              required
              minLength={PASSWORD_MIN_LENGTH}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                if (passwordError !== null) setPasswordError(null);
                if (passwordSuccess) setPasswordSuccess(false);
              }}
              className={fieldClass}
            />
          </label>

          {passwordError !== null && (
            <p role="alert" className="text-sm text-danger">
              {text(passwordError)}
            </p>
          )}

          {passwordSuccess && (
            <p role="status" className="text-sm text-text-secondary">
              {t('profile.passwordChanged')}
            </p>
          )}

          <button
            type="submit"
            disabled={changingPassword}
            aria-busy={changingPassword}
            className="tap-target inline-flex items-center justify-center rounded-field bg-accent px-5 text-sm font-semibold text-accent-contrast transition-colors hover:bg-accent-strong disabled:opacity-50"
          >
            {changingPassword ? t('profile.changingPassword') : t('profile.changePassword')}
          </button>
        </form>
      ) : (
        <section className="space-y-2 rounded-panel border border-hairline bg-panel-bg p-4">
          <h2 className="text-base font-semibold text-text-primary">{t('profile.passwordSection')}</h2>
          <p className="text-sm text-text-secondary">{t('profile.oauthPasswordHint')}</p>
        </section>
      )}
    </div>
  );
}
