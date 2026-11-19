import { type AppError, type Result, err, forbidden, invalid, ok } from '@ott/kernel';

/**
 * Where a profile picture lives in the media bucket (D-122):
 * `avatars/users/<userId>/<uuid>.<ext>`. The server picks the key; the
 * browser only ever hands one back. A key is accepted only when it is
 * exactly the caller's prefix plus one file name, so a key under someone
 * else's prefix, under a group's prefix, or with a `..` segment is refused
 * before anything is looked up (D-53's rule, applied to avatars).
 *
 * Chat's group avatar states the same rule for its own prefix: neither
 * service may import the other's domain.
 */
export const profileAvatarPrefix = (userId: string): string => `avatars/users/${userId}/`;

/** The image types an avatar may be (the contract's `contentType` union), and the extension each key gets. */
const EXTENSION_BY_CONTENT_TYPE: Readonly<Record<string, string>> = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

const FILE_NAME = /^[0-9a-f-]{36}\.(webp|jpg|png)$/;

/**
 * What the object is called in an error message. A profile cover (D-166) lives
 * under the same prefix, under the same key rules, so it reuses these checks and
 * only says `cover` where an avatar would say `avatar`.
 */
export type ImageNoun = 'avatar' | 'cover';

/** Checks what a browser says it is about to upload. */
export const checkAvatarUpload = (
  contentType: string,
  sizeBytes: number,
  maxBytes: number,
  noun: ImageNoun = 'avatar',
): Result<{ extension: string }, AppError> => {
  const extension = EXTENSION_BY_CONTENT_TYPE[contentType];
  if (extension === undefined) return err(invalid(`unsupported ${noun} content type: ${contentType}`));
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) return err(invalid(`${noun} size must be positive`));
  if (sizeBytes > maxBytes) return err(invalid(`${noun} exceeds ${maxBytes} bytes`));
  return ok({ extension });
};

/** The key a new avatar for `userId` is uploaded to. `id` is a fresh uuid. */
export const newProfileAvatarKey = (userId: string, id: string, extension: string): string =>
  `${profileAvatarPrefix(userId)}${id}.${extension}`;

/** A key handed back by a caller: theirs, and one file directly under their prefix. */
export const checkProfileAvatarKey = (
  callerId: string,
  key: string,
  noun: ImageNoun = 'avatar',
): Result<void, AppError> => {
  const prefix = profileAvatarPrefix(callerId);
  if (!key.startsWith(prefix)) return err(forbidden(`${noun} key does not belong to the caller`));
  if (!FILE_NAME.test(key.slice(prefix.length)))
    return err(invalid(`not ${noun === 'cover' ? 'a cover' : 'an avatar'} key`));
  return ok(undefined);
};

/** What S3 reports for an uploaded object must still be an avatar (the presign's limits, checked again). */
export const checkStoredAvatar = (
  stored: { readonly contentType: string; readonly sizeBytes: number },
  maxBytes: number,
  noun: ImageNoun = 'avatar',
): Result<void, AppError> => {
  if (EXTENSION_BY_CONTENT_TYPE[stored.contentType] === undefined) {
    return err(invalid(`stored ${noun} has an unsupported content type: ${stored.contentType}`));
  }
  if (stored.sizeBytes > maxBytes) return err(invalid(`stored ${noun} exceeds ${maxBytes} bytes`));
  return ok(undefined);
};
