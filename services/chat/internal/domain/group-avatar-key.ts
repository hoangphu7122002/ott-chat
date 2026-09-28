import { type AppError, type Result, err, forbidden, invalid, ok } from '@ott/kernel';

/**
 * Where a group's picture lives in the media bucket (D-122):
 * `avatars/conversations/<conversationId>/<uuid>.<ext>`. The server picks the
 * key; the browser only hands one back. A key is accepted for a group only
 * when it is exactly that group's prefix plus one file name, so a key under
 * another group's prefix, under a user's prefix, or with a `..` segment is
 * refused before anything is looked up (D-53's rule, applied to avatars).
 *
 * Identity's profile avatar states the same rule for its own prefix: neither
 * service may import the other's domain.
 */
export const groupAvatarPrefix = (conversationId: string): string =>
  `avatars/conversations/${conversationId}/`;

/** The image types an avatar may be (the contract's `contentType` union), and the extension each key gets. */
const EXTENSION_BY_CONTENT_TYPE: Readonly<Record<string, string>> = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

const FILE_NAME = /^[0-9a-f-]{36}\.(webp|jpg|png)$/;

/** Checks what a browser says it is about to upload. */
export const checkAvatarUpload = (
  contentType: string,
  sizeBytes: number,
  maxBytes: number,
): Result<{ extension: string }, AppError> => {
  const extension = EXTENSION_BY_CONTENT_TYPE[contentType];
  if (extension === undefined) return err(invalid(`unsupported avatar content type: ${contentType}`));
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) return err(invalid('avatar size must be positive'));
  if (sizeBytes > maxBytes) return err(invalid(`avatar exceeds ${maxBytes} bytes`));
  return ok({ extension });
};

/** The key a new avatar for `conversationId` is uploaded to. `id` is a fresh uuid. */
export const newGroupAvatarKey = (conversationId: string, id: string, extension: string): string =>
  `${groupAvatarPrefix(conversationId)}${id}.${extension}`;

/** A key handed back for a group: that group's, and one file directly under its prefix. */
export const checkGroupAvatarKey = (conversationId: string, key: string): Result<void, AppError> => {
  const prefix = groupAvatarPrefix(conversationId);
  if (!key.startsWith(prefix)) return err(forbidden('avatar key does not belong to this group'));
  if (!FILE_NAME.test(key.slice(prefix.length))) return err(invalid('not an avatar key'));
  return ok(undefined);
};

/** What S3 reports for an uploaded object must still be an avatar (the presign's limits, checked again). */
export const checkStoredAvatar = (
  stored: { readonly contentType: string; readonly sizeBytes: number },
  maxBytes: number,
): Result<void, AppError> => {
  if (EXTENSION_BY_CONTENT_TYPE[stored.contentType] === undefined) {
    return err(invalid(`stored avatar has an unsupported content type: ${stored.contentType}`));
  }
  if (stored.sizeBytes > maxBytes) return err(invalid(`stored avatar exceeds ${maxBytes} bytes`));
  return ok(undefined);
};
