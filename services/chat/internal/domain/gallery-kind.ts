import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import type { MessageKind } from './message-kind.js';

/**
 * The content types the shared-media panel shows (D-123): every message kind
 * that carries an attachment. `text` is the one kind that never does, so it
 * is the one kind a gallery cannot be asked for.
 */
export interface GalleryKind extends MessageKind {
  readonly value: 'image' | 'video' | 'document';
}

const VALUES = ['image', 'video', 'document'] as const;
type Value = (typeof VALUES)[number];

const isValue = (input: string): input is Value => (VALUES as readonly string[]).includes(input);

export const createGalleryKind = (input: string): Result<GalleryKind, AppError> => {
  if (!isValue(input)) return err(invalid(`gallery kind must be one of: ${VALUES.join(', ')}`));
  return ok({ value: input });
};
