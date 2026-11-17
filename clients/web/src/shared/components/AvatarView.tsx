import { AVATAR_SHAPE_CLASS, GROUP_GLYPH_PATH, PERSON_GLYPH_PATH } from '@web/shared/model/avatar';
import type { Avatar } from '@web/shared/model/avatar';

/**
 * The one renderer of an {@link Avatar} that `shared/model/avatar.ts` decided.
 * Four sizes, no others: 28 beside a message run, 40 in a header, 48 in a
 * conversation row (40 under Compact density), 96 on a profile card.
 *
 * The picture is drawn over the initials, never instead of them, and hides
 * itself on error — so a dead URL falls back to the initials rather than to the
 * browser's broken-image glyph.
 *
 * `online` adds the presence dot at the bottom-right: a green disc with a ring
 * in the colour of the surface the avatar sits on (`ringClass`, default the
 * panel), so the dot reads as cut out of the avatar rather than pasted on it.
 * The dot is decorative (`aria-hidden`); a caller that wants "online" said in
 * words puts it in the accessible name of the control around the avatar.
 */
const SIZE_CLASS = {
  sm: 'size-avatar text-micro',
  md: 'size-avatar-md text-sm',
  lg: 'size-avatar-lg text-base',
  xl: 'size-24 text-xl',
} as const;

const GLYPH_CLASS = { sm: 'size-4', md: 'size-5', lg: 'size-6', xl: 'size-12' } as const;

const DOT_CLASS = { sm: 'size-2.5', md: 'size-3', lg: 'size-3.5', xl: 'size-4' } as const;

export type AvatarSize = keyof typeof SIZE_CLASS;

export function AvatarView({
  avatar,
  size,
  online = false,
  ringClass = 'ring-panel-bg',
  className = '',
}: {
  readonly avatar: Avatar;
  readonly size: AvatarSize;
  readonly online?: boolean;
  /** A `ring-<surface>` utility naming the surface behind the avatar. */
  readonly ringClass?: string;
  readonly className?: string;
}) {
  return (
    <span aria-hidden="true" className={`relative inline-flex shrink-0 select-none ${className}`}>
      <span
        className={`relative flex items-center justify-center overflow-hidden font-semibold text-accent-contrast ${SIZE_CLASS[size]} ${AVATAR_SHAPE_CLASS[avatar.shape]}`}
        style={{ backgroundColor: avatar.color }}
      >
        {avatar.initials ?? (
          <svg viewBox="0 0 24 24" className={GLYPH_CLASS[size]} fill="currentColor">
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
            className="absolute inset-0 size-full object-cover"
          />
        )}
      </span>
      {online && (
        <span
          data-testid="online-dot"
          className={`absolute right-0 bottom-0 rounded-pill bg-presence-online ring-2 ${ringClass} ${DOT_CLASS[size]}`}
        />
      )}
    </span>
  );
}
