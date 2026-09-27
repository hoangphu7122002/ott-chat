import { useState } from 'react';
import type { FormEvent } from 'react';
import { useProfileQuery, useUpdateProfileMutation } from '@web/modules/profile/hooks/useProfile';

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

/** Two initials at most, so "Nguyễn Hoàng Phú" reads as NP and never wraps. */
function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase();
}

const fieldClass =
  'mt-1.5 block h-tap w-full rounded-field border border-hairline bg-panel-bg px-4 text-sm ' +
  'text-text-primary placeholder:text-text-muted';

export function ProfilePage() {
  const profile = useProfileQuery();
  const updateProfile = useUpdateProfileMutation();
  const [displayName, setDisplayName] = useState<string | null>(null);

  if (profile.isPending) return <p className="text-sm text-text-secondary">Loading profile…</p>;

  if (profile.isError) {
    return (
      <p role="alert" className="text-sm text-danger">
        Could not load your profile.
      </p>
    );
  }

  const value = displayName ?? profile.data.displayName;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    updateProfile.mutate({ displayName: value });
  };

  return (
    <div className="mx-auto w-full max-w-xl space-y-4">
      {/* Who you are, before the form that changes it. */}
      <div className="flex min-w-0 items-center gap-3 rounded-panel border border-hairline bg-panel-bg p-4">
        {profile.data.avatarUrl ? (
          <img
            src={profile.data.avatarUrl}
            alt=""
            className="h-avatar-lg w-avatar-lg shrink-0 rounded-pill object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex h-avatar-lg w-avatar-lg shrink-0 items-center justify-center rounded-pill bg-accent text-base font-semibold text-accent-contrast"
          >
            {initialsOf(profile.data.displayName)}
          </span>
        )}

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
          Email
          <input
            type="email"
            readOnly
            disabled
            value={profile.data.email}
            className={`${fieldClass} bg-surface-hover text-text-muted`}
          />
        </label>

        <label className="block text-sm font-medium text-text-secondary">
          Display name
          <input
            type="text"
            required
            value={value}
            onChange={(event) => setDisplayName(event.target.value)}
            className={fieldClass}
          />
        </label>

        {updateProfile.isError && (
          <p role="alert" className="text-sm text-danger">
            Could not save your profile.
          </p>
        )}

        <button
          type="submit"
          disabled={updateProfile.isPending}
          className="tap-target inline-flex items-center justify-center rounded-field bg-accent px-5 text-sm font-semibold text-accent-contrast transition-colors hover:bg-accent-strong disabled:opacity-50"
        >
          {updateProfile.isPending ? 'Saving…' : 'Save'}
        </button>
      </form>
    </div>
  );
}
