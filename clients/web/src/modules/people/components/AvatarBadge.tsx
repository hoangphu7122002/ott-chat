import { AVATAR_SHAPE_CLASS, GROUP_GLYPH_PATH, PERSON_GLYPH_PATH } from '@web/shared/model/avatar';
import type { Avatar } from '@web/shared/model/avatar';

/**
 * Draws an {@link Avatar} that `shared/model/avatar.ts` decided — the one
 * renderer's answer, never a second one (plan §4). The picture sits over the
 * initials, and hides itself on error so a dead URL degrades to them.
 */
const SIZE_CLASS = {
  md: 'h-10 w-10 text-xs',
  xl: 'h-24 w-24 text-2xl',
} as const;

export function AvatarBadge({
  avatar,
  size = 'md',
}: {
  readonly avatar: Avatar;
  readonly size?: keyof typeof SIZE_CLASS;
}) {
  return (
    <span
      aria-hidden="true"
      className={`relative flex shrink-0 select-none items-center justify-center overflow-hidden font-semibold text-accent-contrast ${SIZE_CLASS[size]} ${AVATAR_SHAPE_CLASS[avatar.shape]}`}
      style={{ backgroundColor: avatar.color }}
    >
      {avatar.initials ?? (
        <svg className="h-1/2 w-1/2" viewBox="0 0 24 24" fill="currentColor">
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
