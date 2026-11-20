import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';

/**
 * The content types the shared-media panel shows (D-123): every message kind
 * that carries an attachment, plus `link` (D-170). A plain `text` message is
 * not a gallery kind.
 */
export interface GalleryKind {
  readonly value: 'image' | 'video' | 'document' | 'link';
}

/**
 * `link` (FR-5.15, D-170) is the one value that is not a message kind: it is a
 * live `text` message whose body holds an http(s) URL. The store maps it to
 * `kind = 'text'` plus {@link LINK_BODY_PATTERN}.
 */
const VALUES = ['image', 'video', 'document', 'link'] as const;

/** The Postgres regex (case-insensitive) for "contains a URL". Same text as the partial index predicate. */
export const LINK_BODY_PATTERN = 'https?://';
type Value = (typeof VALUES)[number];

const isValue = (input: string): input is Value => (VALUES as readonly string[]).includes(input);

export const createGalleryKind = (input: string): Result<GalleryKind, AppError> => {
  if (!isValue(input)) return err(invalid(`gallery kind must be one of: ${VALUES.join(', ')}`));
  return ok({ value: input });
};
