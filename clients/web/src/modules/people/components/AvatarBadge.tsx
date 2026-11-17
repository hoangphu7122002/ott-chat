import { AvatarView } from '@web/shared/components/AvatarView';
import type { Avatar } from '@web/shared/model/avatar';

/**
 * Draws an {@link Avatar} that `shared/model/avatar.ts` decided, at one of the
 * two sizes a people screen needs (40 for a row, 96 for a profile card) —
 * `AvatarView` is the one renderer; this only picks the size by name.
 */
export function AvatarBadge({
  avatar,
  size = 'md',
}: {
  readonly avatar: Avatar;
  readonly size?: 'md' | 'xl';
}) {
  return <AvatarView avatar={avatar} size={size} />;
}
