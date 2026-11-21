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
import { SetPasswordSection } from '@web/modules/profile/components/SetPasswordSection';
import { DeleteAccountDialog } from '@web/modules/profile/components/DeleteAccountDialog';
import { PrivacySection } from '@web/modules/profile/components/PrivacySection';
import { BackgroundNotificationsRow } from '@web/modules/profile/components/BackgroundNotificationsRow';
import {
  useProfileAvatarUpload,
  useProfileCoverUpload,
  useProfileQuery,
  useUpdateProfileMutation,
} from '@web/modules/profile/hooks/useProfile';
import { ConfirmDialog } from '@web/shared/feedback';
import { AvatarPicker, CoverPicker } from '@web/shared/upload';
import { IosInstallRow, buttonClass } from '@web/shared/ui';
import { AVATAR_INPUT_MAX_BYTES, AVATAR_INPUT_TYPES } from '@web/shared/upload/avatarImage';
import type { Avatar } from '@web/shared/model/avatar';
import { AVATAR_SHAPE_CLASS, PERSON_GLYPH_PATH, personAvatar } from '@web/shared/model/avatar';
import { CoverBanner } from '@web/shared/components/CoverBanner';
import { SegmentedControl } from '@web/shared/components/SegmentedControl';
import { coverPresence } from '@web/shared/model/cover';
import { ApkDownloadLink, AppUpdateRow } from '@web/modules/download';
import { NotificationTypesSection, PushNotificationsRow, WebPushRow } from '@web/modules/push';
import { LocaleSwitch, INTL_LOCALE, useI18n } from '@web/shared/i18n';
import { isNativeApp, readAppBuild } from '@web/shared/platform';
import { useDisplayPreferences } from '@web/shared/theme/useDisplayPreferences';
import type { FailureText } from '@web/shared/i18n';

/**
 * Thin view (ADR-007 §1): request, render, done. Profile has no client-side rule
 * to get wrong, so there is no `model/` here — `GET /me` feeds the form, `PATCH /me`
 * saves it, and TanStack Query owns the server state.
 *
 * Layout: this renders into the shell's non-chat column (already scrolling,
 * gutter-padded, with the "Profile" heading and Sign out in its header) as one
 * centred column of cards. There is no section nav: three links to a page that
 * fits on a screen added a box of chrome and nothing to jump over.
 *
 * ### Sections, each with its own explicit save (UX forms slice)
 * - **Hồ sơ** — photo and display name. The name has a Save button; the photo
 *   saves on "Use photo" (it is not a field of the name form, so Save never
 *   re-sends it). The accepted types and the size limit are written above the
 *   picker, before anyone picks.
 * - **Bảo mật** — change password, its own submit. Language is a preference,
 *   not a field, and still saves on the tap.
 * - Removing the photo sits beside "Change photo" in the hero, behind a confirm
 *   dialog that names what is lost. There is no "danger zone": nothing else here
 *   is destructive.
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

/** A settings card. Titles are `h2`; the h1 is the shell's page title. */
const sectionClass = 'scroll-mt-4 space-y-5 rounded-panel border border-hairline bg-panel-bg p-5 @3xl:p-6';
const sectionTitleClass = 'text-lg font-semibold text-text-primary';
/** One preference: the name on the left, the control on the right, a hairline between rows. */
const settingRowClass = 'flex min-w-0 flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0';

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
  // And the cover's own (D-167), for the same reason.
  const removeCover = useUpdateProfileMutation();
  const avatarUpload = useProfileAvatarUpload();
  const coverUpload = useProfileCoverUpload();
  const ids = useId();
  const nameId = `${ids}-name`;
  const [displayName, setDisplayName] = useState<string | null>(null);
  // Leaving the field (or a submit) is what lets its error show; after that it is live.
  const [nameRevealed, setNameRevealed] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [confirmingRemoveCover, setConfirmingRemoveCover] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const changing = useRef(false);
  const [passwordError, setPasswordError] = useState<FailureText | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState(false);
  // A first password was just set: said once, above whichever form the section shows next.
  const [passwordWasSet, setPasswordWasSet] = useState(false);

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
  const cover = coverPresence(profile.data.coverUrl);
  // Seeded on your id, exactly like every other person in the app — not on
  // anything about this screen.
  const me = personAvatar({
    userId: profile.data.id,
    displayName: profile.data.displayName,
    avatarUrl: profile.data.avatarUrl,
  });
  // One sentence of limits for both pictures: the same types, the same input cap.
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
    // One centred column of cards: the three-link section nav beside it was
    // a list of anchors to a page that already fits on one screen.
    <div className="w-full">
      <div className="mx-auto w-full max-w-3xl">
        <div className="min-w-0 space-y-6">
          {/* ── Hồ sơ ───────────────────────────────────────────────────────── */}
          <section
            id="settings-profile"
            aria-labelledby={`${ids}-profile`}
            className="scroll-mt-4 overflow-hidden rounded-panel border border-hairline bg-panel-bg"
          >
            <h2 id={`${ids}-profile`} tabIndex={-1} className="sr-only focus:not-sr-only focus:p-2">
              {t('profile.section.profile')}
            </h2>

            {/* ONE hero for you: the photo, the name, the email and the photo
                controls. FR-1.3, D-122 — the photo is uploaded, cropped and
                resized in the browser and saved the moment you choose "Use
                photo": it is not a field of the form below, so Save neither
                needs it nor touches it. */}
            <CoverBanner coverUrl={cover} flatClassName="h-24 @3xl:h-32" />
            <div className="-mt-14 flex min-w-0 flex-col gap-4 px-5 @xl:flex-row @xl:items-start @3xl:px-6">
              <ProfileAvatar
                avatar={me}
                className="size-28 shrink-0 text-xl ring-4 ring-panel-bg @3xl:size-32 @3xl:text-2xl"
                label={t('profile.avatarLabel')}
              />
              <div className="min-w-0 flex-1 space-y-3 @xl:pt-[3.75rem]">
                <div className="min-w-0">
                  <p className="ellipsis text-xl font-semibold text-text-primary">
                    {profile.data.displayName}
                  </p>
                  <p className="ellipsis text-sm text-text-secondary">{profile.data.email}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <AvatarPicker
                    target={avatarUpload.target}
                    shape="circle"
                    onSaved={avatarUpload.refresh}
                    disabled={removePhoto.isPending}
                  />
                  {hasPhoto && (
                    <button
                      type="button"
                      disabled={removePhoto.isPending}
                      onClick={() => {
                        removePhoto.reset();
                        setConfirmingRemove(true);
                      }}
                      className={`${buttonClass('quiet')} px-4`}
                    >
                      {t('avatar.remove')}
                    </button>
                  )}
                </div>
                {/* The constraint, before the person gets it wrong (WCAG 3.3.2). */}
                <p className="text-xs text-text-muted">
                  {t('profile.avatarRules', { types: rules.types, size: rules.size })}
                </p>
                {/* D-167 — the cover: the banner above, changed or removed next to the photo's controls. */}
                <div className="flex flex-wrap items-start gap-2">
                  <CoverPicker
                    target={coverUpload.target}
                    hasCover={cover !== null}
                    onSaved={coverUpload.refresh}
                    disabled={removeCover.isPending}
                  />
                  {cover !== null && (
                    <button
                      type="button"
                      disabled={removeCover.isPending}
                      onClick={() => {
                        removeCover.reset();
                        setConfirmingRemoveCover(true);
                      }}
                      className={`${buttonClass('quiet')} px-4`}
                    >
                      {t('cover.remove')}
                    </button>
                  )}
                </div>
                <p className="text-xs text-text-muted">
                  {t('cover.rules', { types: rules.types, size: rules.size })}
                </p>
              </div>
            </div>

            <form
              noValidate
              onSubmit={handleSubmit}
              className="mt-5 space-y-4 border-t border-hairline p-5 @3xl:p-6"
            >
              <div className="max-w-md">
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
              </div>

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

          {/* ── Giao diện và ngôn ngữ ─────────────────────────────────────────
              The language of the whole app and the theme and density of this
              device: preferences, not fields of any form, so each saves on the
              tap rather than on a Save. They are remembered in this browser (the
              theme and density) or in the app (the language), not on the account. */}
          <section
            id="settings-appearance"
            aria-labelledby={`${ids}-appearance`}
            className="scroll-mt-4 divide-y divide-hairline rounded-panel border border-hairline bg-panel-bg p-5 @3xl:p-6"
          >
            <h2
              id={`${ids}-appearance`}
              tabIndex={-1}
              className={`${sectionTitleClass} pb-4 focus:outline-none`}
            >
              {t('profile.section.appearance')}
            </h2>
            <div className={settingRowClass}>
              <span id="language-label" className="text-sm font-medium text-text-primary">
                {t('settings.language')}
              </span>
              <LocaleSwitch labelledBy="language-label" />
            </div>
            <div className={settingRowClass}>
              <span id="theme-label" className="text-sm font-medium text-text-primary">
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
            <div className={settingRowClass}>
              <span id="density-label" className="text-sm font-medium text-text-primary">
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
            <IosInstallRow className={settingRowClass} />
            <BackgroundNotificationsRow className={settingRowClass} />
            <WebPushRow className={settingRowClass} />
            <AppRow />
          </section>

          {/* ── Loại thông báo (FR-8.7, D-193) ───────────────────────────────── */}
          <NotificationTypesSection />

          {/* ── Quyền riêng tư (FR-3.9, D-173) ──────────────────────────────── */}
          <PrivacySection />

          {/* ── Bảo mật ───────────────────────────────────────────────────────── */}
          {/* FR-1.4 — Change password. Re-authenticates with the current password
              before updating to the new password. For accounts with no password
              (Google, or an emailed code; `accountHasPassword`, BUG-017) there is no current
              password to ask for, so it offers "Set a password" instead; once set, the
              section turns into the change form with the signed-in session intact. */}
          <section id="settings-security" aria-labelledby={`${ids}-security`} className={sectionClass}>
            <h2 id={`${ids}-security`} tabIndex={-1} className={`${sectionTitleClass} focus:outline-none`}>
              {t('profile.section.security')}
            </h2>

            {/* On the page before its text arrives, so the confirmation is announced. */}
            <p role="status" className={passwordWasSet ? 'text-sm font-medium text-text-primary' : 'sr-only'}>
              {passwordWasSet ? t('profile.passwordSet') : ''}
            </p>

            {hasPassword ? (
              <form noValidate onSubmit={handlePasswordSubmit} className="max-w-md space-y-4">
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
              <SetPasswordSection
                email={auth.status === 'signedIn' ? auth.user.email : ''}
                setPassword={auth.setPassword}
                requestCode={auth.requestPasswordCode}
                onSet={() => setPasswordWasSet(true)}
                buttonClass={saveButtonClass}
              />
            )}
          </section>

          {/* ── Xóa tài khoản ─────────────────────────────────────────────────
              FR-1.10 — the one destructive action on this page, so it has a
              section of its own. Kept quiet: a hint and one danger button; the
              dialog says what is lost and asks for the email. */}
          <section
            id="settings-delete-account"
            aria-labelledby={`${ids}-delete`}
            className="scroll-mt-4 flex flex-wrap items-center justify-between gap-3 rounded-panel border border-hairline bg-panel-bg p-5 @3xl:p-6"
          >
            <div className="min-w-0 space-y-1">
              <h2 id={`${ids}-delete`} className="text-sm font-semibold text-text-primary">
                {t('profile.deleteAccount.section')}
              </h2>
              <p className="text-sm text-text-secondary">{t('profile.deleteAccount.hint')}</p>
            </div>
            <button
              type="button"
              data-testid="delete-account-open"
              onClick={() => setDeletingAccount(true)}
              className="tap-target rounded-field border border-danger px-4 text-sm font-semibold text-danger transition-colors hover:bg-danger hover:text-accent-contrast"
            >
              {t('profile.deleteAccount.open')}
            </button>
          </section>
        </div>
      </div>

      {deletingAccount && (
        <DeleteAccountDialog email={profile.data.email} onCancel={() => setDeletingAccount(false)} />
      )}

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

      {/* The same for the cover: it goes back to the plain banner, and asks first. */}
      {confirmingRemoveCover && (
        <ConfirmDialog
          title={t('cover.removeConfirmTitle')}
          body={t('cover.removeConfirmBody')}
          confirmLabel={t('cover.remove')}
          cancelLabel={t('people.dialogCancel')}
          fallbackFocus={() => document.getElementById(`${ids}-profile`)}
          pending={removeCover.isPending}
          error={removeCover.isError ? t('cover.removeFailed', { reason: removeCover.error.message }) : null}
          onConfirm={() =>
            removeCover.mutate({ coverUrl: null }, { onSuccess: () => setConfirmingRemoveCover(false) })
          }
          onCancel={() => setConfirmingRemoveCover(false)}
        />
      )}
    </div>
  );
}

/**
 * The last row of the appearance section: in a browser, the way to the Android
 * app's download page (nothing at all when no APK is published); inside the
 * installed app, which web build it carries — that copy never updates by itself.
 */
function AppRow() {
  const { t, locale } = useI18n();
  if (!isNativeApp()) {
    return <ApkDownloadLink align="start" wrapperClassName={settingRowClass} />;
  }
  const build = readAppBuild();
  const date = build
    ? new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: 'medium' }).format(new Date(build.builtAt))
    : null;
  return (
    <>
      {build && date && (
        <div className={settingRowClass}>
          <span className="text-sm font-medium text-text-primary">{t('profile.app.version')}</span>
          <span className="text-sm text-text-secondary">
            {t('profile.app.versionValue', { version: build.version, date })}
          </span>
        </div>
      )}
      <PushNotificationsRow />
      <AppUpdateRow />
    </>
  );
}
