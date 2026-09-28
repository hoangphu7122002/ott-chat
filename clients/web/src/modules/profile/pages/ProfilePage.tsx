import { useState } from 'react';
import type { FormEvent } from 'react';
import { useProfileQuery, useUpdateProfileMutation } from '@web/modules/profile/hooks/useProfile';
import type { Avatar } from '@web/shared/model/avatar';
import { AVATAR_SHAPE_CLASS, PERSON_GLYPH_PATH, personAvatar } from '@web/shared/model/avatar';
import { LocaleSwitch, useI18n } from '@web/shared/i18n';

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
 * generated fallback — but the fallback is still drawn underneath, so a URL you
 * typed wrong shows your initials rather than a broken-image icon. That is the
 * one case this screen can actually produce: the field takes any URL and saves
 * it unverified.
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
  const { t } = useI18n();
  const profile = useProfileQuery();
  const updateProfile = useUpdateProfileMutation();
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

  if (profile.isPending) return <p className="text-sm text-text-secondary">{t('profile.loading')}</p>;

  if (profile.isError) {
    return (
      <p role="alert" className="text-sm text-danger">
        {t('profile.loadFailed')}
      </p>
    );
  }

  const value = displayName ?? profile.data.displayName;
  const avatarValue = avatarUrl ?? profile.data.avatarUrl ?? '';
  // Seeded on your id, exactly like every other person in the app — not on
  // anything about this screen.
  const me = personAvatar({
    userId: profile.data.id,
    displayName: profile.data.displayName,
    avatarUrl: profile.data.avatarUrl,
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // FR-1.3: the avatar is saved with the name. An empty field clears it.
    const trimmedAvatar = avatarValue.trim();
    updateProfile.mutate({ displayName: value, avatarUrl: trimmedAvatar.length > 0 ? trimmedAvatar : null });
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

      {/* Who you are, before the form that changes it. */}
      <div className="flex min-w-0 items-center gap-3 rounded-panel border border-hairline bg-panel-bg p-4">
        <ProfileAvatar avatar={me} className="h-avatar-lg w-avatar-lg" />

        <div className="min-w-0">
          <p className="ellipsis text-base font-semibold text-text-primary">{profile.data.displayName}</p>
          <p className="ellipsis text-sm text-text-secondary">{profile.data.email}</p>
        </div>
      </div>

      <form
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
            value={value}
            onChange={(event) => setDisplayName(event.target.value)}
            className={fieldClass}
          />
        </label>

        {/* FR-1.3 (main, `94395f9`) — the avatar, drawn with the same tokens as
            everything else on this screen rather than the `slate-*` it arrived
            in. It sits beside the field so what the URL *is for* is obvious,
            but it shows the **saved** `profile.data.avatarUrl`, not what is in
            the field: typing a URL changes nothing here until Save. Making it
            live is a behaviour change, which the UI-redesign brief forbids —
            the comment used to claim it already was (T17 noticed, T25 fixed
            the comment rather than the behaviour). */}
        <div className="flex items-end gap-3">
          <ProfileAvatar
            avatar={me}
            className="h-avatar-lg w-avatar-lg border border-hairline"
            label={t('profile.avatarLabel')}
          />
          <label className="block min-w-0 flex-1 text-sm font-medium text-text-secondary">
            {t('profile.avatarUrl')}
            <input
              type="url"
              placeholder={t('profile.avatarPlaceholder')}
              value={avatarValue}
              onChange={(event) => setAvatarUrl(event.target.value)}
              className={fieldClass}
            />
          </label>
        </div>

        {updateProfile.isError && (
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
    </div>
  );
}
