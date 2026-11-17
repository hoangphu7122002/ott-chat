import { AvatarView } from '@web/shared/components/AvatarView';
import type { Avatar } from '@web/shared/model/avatar';

/**
 * Draws an {@link Avatar} that `shared/model/avatar.ts` decided, at one of the
 * three sizes a people screen needs (40 compact, 48 for a row, 96 for a profile card) —
 * `AvatarView` is the one renderer; this only picks the size by name.
 */
export function AvatarBadge({
  avatar,
  size = 'lg',
  className = '',
}: {
  readonly avatar: Avatar;
  readonly className?: string;
  readonly size?: 'md' | 'lg' | 'xl';
}) {
  return <AvatarView avatar={avatar} size={size} className={className} />;
}
