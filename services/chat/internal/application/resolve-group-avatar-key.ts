import { err, notFound, ok, type AppError, type Result } from '@ott/kernel';
import { AVATAR_MAX_BYTES } from '@chat/contract/api/avatar.js';
import { checkGroupAvatarKey, checkStoredAvatar } from '@chat/domain/group-avatar-key.js';
import type { AvatarStorage, ConversationRepository } from './ports.js';
import { requireGroupOwner } from './require-group-owner.js';

export interface ResolveGroupAvatarKeyInput {
  readonly conversationId: string;
  readonly callerId: string;
  readonly key: string;
}

/**
 * FR-2.6, D-122, D-53: `PATCH /conversations/:id { avatarKey }`, before
 * anything is stored. The caller must own the group, the key must be under
 * this group's prefix, an object must be there, and what S3 holds must still
 * be an avatar. Only then is the key turned into the public URL that
 * `changeGroupAvatar` stores.
 */
export const resolveGroupAvatarKey = async (
  ports: { conversations: ConversationRepository; avatars: AvatarStorage },
  input: ResolveGroupAvatarKeyInput,
): Promise<Result<string, AppError>> => {
  const owner = await requireGroupOwner(ports.conversations, input.conversationId, input.callerId);
  if (!owner.ok) return owner;

  const owned = checkGroupAvatarKey(input.conversationId, input.key);
  if (!owned.ok) return owned;

  const stored = await ports.avatars.head(input.key);
  if (!stored.ok) return stored;
  if (stored.value === null) return err(notFound('avatar object'));

  const valid = checkStoredAvatar(stored.value, AVATAR_MAX_BYTES);
  if (!valid.ok) return valid;

  return ok(ports.avatars.publicUrl(input.key));
};
