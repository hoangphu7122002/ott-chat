import { useState } from 'react';
import type { FormEvent } from 'react';
import { useProfileQuery, useUpdateProfileMutation } from '@web/modules/profile/hooks/useProfile';

/**
 * Thin view (ADR-007 §1): request, render, done. Profile has no client-side rule
 * to get wrong, so there is no `model/` here — `GET /me` feeds the form, `PATCH /me`
 * saves it, and TanStack Query owns the server state.
 */
export function ProfilePage() {
  const profile = useProfileQuery();
  const updateProfile = useUpdateProfileMutation();
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

  if (profile.isPending) return <p className="text-sm text-slate-500">Loading profile…</p>;

  if (profile.isError) {
    return (
      <p role="alert" className="text-sm text-red-600">
        Could not load your profile.
      </p>
    );
  }

  const value = displayName ?? profile.data.displayName;
  const avatarValue = avatarUrl ?? profile.data.avatarUrl ?? '';

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // FR-1.3: the avatar is saved with the name. An empty field clears it.
    const trimmedAvatar = avatarValue.trim();
    updateProfile.mutate({ displayName: value, avatarUrl: trimmedAvatar.length > 0 ? trimmedAvatar : null });
  };

  return (
    <section className="max-w-md space-y-4 rounded-xl bg-white p-6 shadow-sm">
      <h2 className="text-lg font-semibold text-slate-900">Profile</h2>

      <form onSubmit={handleSubmit} className="space-y-4">
        <label className="block text-sm font-medium text-slate-700">
          Email
          <input
            type="email"
            readOnly
            disabled
            value={profile.data.email}
            className="mt-1 w-full rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"
          />
        </label>

        <label className="block text-sm font-medium text-slate-700">
          Display name
          <input
            type="text"
            required
            value={value}
            onChange={(event) => setDisplayName(event.target.value)}
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
        </label>

        <div className="flex items-end gap-3">
          {profile.data.avatarUrl ? (
            <img
              src={profile.data.avatarUrl}
              alt="Your avatar"
              className="h-12 w-12 flex-none rounded-full border border-slate-200 object-cover"
            />
          ) : (
            <div
              aria-label="No avatar"
              className="flex h-12 w-12 flex-none items-center justify-center rounded-full bg-slate-200 text-sm font-medium text-slate-600"
            >
              {profile.data.displayName.slice(0, 1).toUpperCase()}
            </div>
          )}
          <label className="block flex-1 text-sm font-medium text-slate-700">
            Avatar URL
            <input
              type="url"
              placeholder="https://…"
              value={avatarValue}
              onChange={(event) => setAvatarUrl(event.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
        </div>

        {updateProfile.isError && (
          <p role="alert" className="text-sm text-red-600">
            Could not save your profile: {updateProfile.error.message}
          </p>
        )}

        <button
          type="submit"
          disabled={updateProfile.isPending}
          className="rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {updateProfile.isPending ? 'Saving…' : 'Save'}
        </button>
      </form>
    </section>
  );
}
