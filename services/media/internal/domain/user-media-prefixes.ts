import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';

/**
 * Where one user's objects live in the media bucket (D-53, D-122) — the only
 * thing this service knows about keys:
 *
 * - `uploads/<userId>/<uuid>`       files they sent in a conversation (chat presigns them)
 * - `avatars/users/<userId>/<uuid>` their profile picture (identity presigns it)
 *
 * Group avatars (`avatars/conversations/<id>/`) belong to the group, not to a
 * person, and are left alone.
 *
 * The id is checked before it is spliced into a prefix: an id with a `/`, a
 * `..` or nothing at all would turn "delete this user's files" into "delete
 * someone else's" or the whole bucket.
 */
const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const userMediaPrefixes = (userId: string): Result<readonly string[], AppError> => {
  if (!USER_ID.test(userId)) return err(invalid('not a user id'));
  return ok([`uploads/${userId}/`, `avatars/users/${userId}/`]);
};
