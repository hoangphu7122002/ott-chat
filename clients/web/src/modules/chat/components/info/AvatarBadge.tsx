import type { Avatar } from '@web/shared/model/avatar';
import { AVATAR_SHAPE_CLASS, GROUP_GLYPH_PATH, PERSON_GLYPH_PATH } from '@web/shared/model/avatar';

/**
 * Draws an `Avatar` from `shared/model/avatar.ts` (plan §4: one renderer's
 * decision). The picture goes over the initials and hides itself `onError`,
 * so a dead URL falls back to the same initials the list row shows. The
 * size and text classes come from the caller.
 */
export function AvatarBadge({ avatar, className }: { readonly avatar: Avatar; readonly className: string }) {
  return (
    <span
      aria-hidden="true"
      className={`relative flex shrink-0 select-none items-center justify-center overflow-hidden font-semibold text-accent-contrast ${AVATAR_SHAPE_CLASS[avatar.shape]} ${className}`}
      style={{ backgroundColor: avatar.color }}
    >
      {avatar.initials ?? (
        <svg viewBox="0 0 24 24" className="h-1/2 w-1/2" fill="currentColor">
          <path d={avatar.glyph === 'group' ? GROUP_GLYPH_PATH : PERSON_GLYPH_PATH} />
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
