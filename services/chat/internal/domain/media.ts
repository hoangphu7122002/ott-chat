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
  /** Audio only (FR-5.14): the waveform, 40..64 integers 0..255, taken at record time. */
  readonly peaks?: readonly number[];
}

/** One kind's size/content-type limit — the same shape `contract/api/media.ts`'s `MEDIA_LIMITS` carries per kind. */
export interface MediaLimit {
  readonly maxSizeBytes: number;
  readonly allowedContentTypes: readonly string[];
  /** Audio only (FR-5.14): the longest recording, in milliseconds. */
  readonly maxDurationMs?: number;
}

/**
 * FR-5.14, D-168 — the waveform a voice message carries. Declared here again
 * rather than imported from `contract/api/media.ts` (rule 1: the domain imports
 * only the standard library); `tests/unit/domain/media.test.ts` pins the two
 * copies together so they cannot drift.
 */
export const PEAKS_MIN = 40;
export const PEAKS_MAX = 64;
export const PEAK_MAX_VALUE = 255;

const validatePeaks = (peaks: readonly number[] | undefined): Result<void, AppError> => {
  if (peaks === undefined) return err(invalid('an audio message requires its waveform (peaks)'));
  if (peaks.length < PEAKS_MIN || peaks.length > PEAKS_MAX) {
    return err(invalid(`an audio waveform has ${PEAKS_MIN} to ${PEAKS_MAX} peaks, got ${peaks.length}`));
  }
  if (!peaks.every((peak) => Number.isInteger(peak) && peak >= 0 && peak <= PEAK_MAX_VALUE)) {
    return err(invalid(`every peak must be an integer from 0 to ${PEAK_MAX_VALUE}`));
  }
  return ok(undefined);
};

/** Only an audio message carries `durationMs` bounds and `peaks`; any other kind must not carry peaks. */
const validateAudioShape = (
  attachment: Pick<Attachment, 'durationMs' | 'peaks'>,
  limit: MediaLimit,
): Result<void, AppError> => {
  const { durationMs } = attachment;
  if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs < 1) {
    return err(invalid('an audio message requires a positive durationMs'));
  }
  if (limit.maxDurationMs !== undefined && durationMs > limit.maxDurationMs) {
    return err(invalid(`an audio message may last at most ${limit.maxDurationMs} ms`));
  }
  return validatePeaks(attachment.peaks);
};

/**
 * Ties a message `kind` to whether it may carry an attachment (FR-5.2 …
 * FR-5.4):
 *
 * - `text` has a body and **no** attachment; nor has `poll` (FR-5.17), whose body is its question.
 * - `image`/`video`/`document`/`audio` has an attachment and an **empty**
 *   body, and the attachment's content type and size must fit `limit` — the
 *   kind's entry in `contract/api/media.ts`'s `MEDIA_LIMITS`.
 * - `audio` (FR-5.14, D-168) additionally needs `durationMs` between 1 and
 *   `limit.maxDurationMs`, and `peaks` of 40..64 integers 0..255. The size
 *   alone cannot bound a recording's length (10 MB is ~45 min of voice), so the
 *   duration the sender claims is the cap — it is not verifiable server-side
 *   without decoding audio, which this system never does (D-51); the 10 MB
 *   size cap is what bounds a lie.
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
  attachment: Pick<Attachment, 'contentType' | 'sizeBytes' | 'durationMs' | 'peaks'> | undefined,
  limit: MediaLimit | undefined,
): Result<void, AppError> => {
  if (kind.value === 'text' || kind.value === 'poll') {
    return attachment === undefined
      ? ok(undefined)
      : err(invalid(`a ${kind.value} message may not carry an attachment`));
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
  if (kind.value === 'audio') return validateAudioShape(attachment, limit);
  if (attachment.peaks !== undefined) {
    return err(invalid(`a ${kind.value} message may not carry a waveform`));
  }
  return ok(undefined);
};
