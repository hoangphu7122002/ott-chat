import { type AppError, type Result, err, invalid, ok } from '@ott/kernel';
import type { MessageKind } from './message-kind.js';

/**
 * A stored attachment (GLOSSARY.md "Message" — the media block a non-text
 * message carries instead of a body). Same shape `MediaDto`
 * (`contract/api/message.ts`) carries over the wire, but declared again here
 * rather than imported: rule 1 confines `internal/domain/` to the standard
 * library, and a wire DTO lives in `contract/`.
 */
export interface Attachment {
  readonly key: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly filename?: string;
  readonly durationMs?: number;
  readonly posterKey?: string;
}

/** One kind's size/content-type limit — the same shape `contract/api/media.ts`'s `MEDIA_LIMITS` carries per kind. */
export interface MediaLimit {
  readonly maxSizeBytes: number;
  readonly allowedContentTypes: readonly string[];
}

/**
 * Ties a message `kind` to whether it may carry an attachment (FR-5.2 …
 * FR-5.4):
 *
 * - `text` has a body and **no** attachment.
 * - `image`/`video`/`document` has an attachment and an **empty** body, and
 *   the attachment's content type and size must fit `limit` — the kind's
 *   entry in `contract/api/media.ts`'s `MEDIA_LIMITS`.
 *
 * **Enforced here even though the presign (release #6, T2) already enforces
 * the same size and content-type limits at upload time.** The presign is a
 * condition S3 checks the instant bytes arrive; this is the rule that decides
 * whether a *row* may exist. A client that uploaded within the presign's
 * limits and then claims a different kind — or claims a size the object does
 * not have — must be refused here regardless of what S3 already allowed.
 * Two enforcement points, deliberately (D-53's other half): the presign
 * cannot see what a client claims afterwards, and this function never sees
 * what was actually uploaded until the caller passes it the numbers
 * `MediaUrlSigner.verify` returned.
 *
 * `limit` is **passed in, never looked up here**: rule 1 (`internal/domain/`
 * imports only the standard library) forbids this file from importing
 * `contract/api/media.ts` itself — `MEDIA_LIMITS[kind]` is the application
 * layer's job (`send-message.ts`, which may import `contract/`), and this
 * function only knows what it is handed.
 */
export const validateAttachment = (
  kind: MessageKind,
  body: string,
  attachment: Pick<Attachment, 'contentType' | 'sizeBytes'> | undefined,
  limit: MediaLimit | undefined,
): Result<void, AppError> => {
  if (kind.value === 'text') {
    return attachment === undefined
      ? ok(undefined)
      : err(invalid('a text message may not carry an attachment'));
  }

  if (attachment === undefined) {
    return err(invalid(`a ${kind.value} message requires an attachment`));
  }
  if (body !== '') {
    return err(invalid(`a ${kind.value} message may not have a body`));
  }
  if (limit === undefined) {
    return err(invalid(`no size/content-type limit is known for kind "${kind.value}"`));
  }
  if (!limit.allowedContentTypes.includes(attachment.contentType)) {
    return err(
      invalid(`content type "${attachment.contentType}" is not allowed for a ${kind.value} message`),
    );
  }
  if (attachment.sizeBytes > limit.maxSizeBytes) {
    return err(invalid(`attachment exceeds the ${kind.value} size limit of ${limit.maxSizeBytes} bytes`));
  }
  return ok(undefined);
};
