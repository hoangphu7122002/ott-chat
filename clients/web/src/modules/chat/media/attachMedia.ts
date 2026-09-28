import type { MediaDto } from '@chat/contract/api/message';
import type { MediaKind, MediaUploadUrlResponse } from '@chat/contract/api/media';
import type { ApiError } from '@web/api';
import type { ChatService } from '@web/modules/chat/services';
import type { AttachmentValidationError } from './validateAttachment';
import { validateAttachment } from './validateAttachment';
import type { UploadProgress } from './upload';
import { UploadError, uploadToS3 } from './upload';
import type { CapturedPosterFrame } from './posterFrame';
import { capturePosterFrame } from './posterFrame';

/** What `attachMedia` needs a file to structurally be — a real `File` satisfies it. */
export interface AttachableFile {
  readonly type: string;
  readonly size: number;
  readonly name: string;
}

export type AttachMediaError =
  | { readonly step: 'validate'; readonly error: AttachmentValidationError }
  | { readonly step: 'poster'; readonly error: Error }
  | { readonly step: 'upload-url'; readonly error: ApiError }
  | { readonly step: 'upload'; readonly error: UploadError };

export type AttachMediaResult =
  // `kind` rides along so the caller (Composer) can build a SendMessageRequest
  // without re-deriving it from the content type a second time — `validate`
  // already worked it out once, from the same MEDIA_LIMITS this whole ticket
  // reads everywhere else.
  | { readonly ok: true; readonly media: MediaDto; readonly kind: MediaKind }
  | { readonly ok: false; readonly error: AttachMediaError };

export interface AttachMediaDeps {
  // Declared against the full `MediaUploadUrlResponse` (what this module
  // always actually has and passes) rather than `typeof uploadToS3`'s own
  // narrower `Pick<…, 'url' | 'fields'>` — `uploadToS3` itself is still
  // assignable here (it asks for less than it is given), and a test's fake
  // can read `.key` off `target` without re-declaring that narrower Pick type.
  upload: (
    target: MediaUploadUrlResponse,
    file: Blob,
    filename: string,
    onProgress?: (progress: UploadProgress) => void,
  ) => Promise<void>;
  capturePoster: typeof capturePosterFrame;
}

const defaultDeps: AttachMediaDeps = { upload: uploadToS3, capturePoster: capturePosterFrame };

/**
 * `File → MediaDto`, ticket #45's whole pipeline: validate, ask for an upload
 * URL, upload straight to S3, and — for a video — draw and upload a poster
 * frame first. Injected `chatService` and `deps` so a test drives every step
 * without a real network call or a real `<video>`/`<canvas>`.
 *
 * Only `getMediaUploadUrl` is used from `chatService` here — the final
 * `sendMessage` with the resulting `MediaDto` is the caller's job (`Composer`
 * hands it to the existing `onSend`, exactly like a text message), so this
 * function never needs to know about `clientMsgId` or the message list.
 */
export async function attachMedia(
  chatService: Pick<ChatService, 'getMediaUploadUrl'>,
  conversationId: string,
  file: AttachableFile & Blob,
  onProgress?: (progress: UploadProgress) => void,
  deps: AttachMediaDeps = defaultDeps,
): Promise<AttachMediaResult> {
  const validation = validateAttachment(file);
  if (!validation.ok) return { ok: false, error: { step: 'validate', error: validation.error } };

  let poster: CapturedPosterFrame | undefined;
  if (validation.kind === 'video') {
    try {
      // 18 minutes into a 20-minute file is the acceptance criterion for
      // *viewing* (NFR-8's seek test) — the poster itself just needs a frame
      // that is not a black opening title card, so 1s in is enough and stays
      // cheap even for a video right at the size limit.
      poster = await deps.capturePoster(file, 1);
    } catch (cause) {
      return {
        ok: false,
        error: { step: 'poster', error: cause instanceof Error ? cause : new Error(String(cause)) },
      };
    }
  }

  // Carried as one option value, not two separate `let`s — `exactOptionalPropertyTypes`
  // (on for this client) forbids assigning `undefined` to an optional property
  // explicitly, and spreading `{ durationMs, posterKey }` from two independently
  // `string | undefined`-typed locals would do exactly that even on the branch
  // where they are always set together.
  let posterInfo: { readonly durationMs: number; readonly posterKey: string } | undefined;
  if (poster) {
    const posterUpload = await uploadOne(
      chatService,
      conversationId,
      { type: 'image/jpeg', size: poster.blob.size },
      poster.blob,
      `${file.name}.poster.jpg`,
      undefined,
      deps,
    );
    if (!posterUpload.ok) return posterUpload;
    posterInfo = { durationMs: poster.durationMs, posterKey: posterUpload.key };
  }

  const fileUpload = await uploadOne(chatService, conversationId, file, file, file.name, onProgress, deps);
  if (!fileUpload.ok) return fileUpload;

  const media: MediaDto = {
    key: fileUpload.key,
    contentType: file.type,
    sizeBytes: file.size,
    filename: file.name,
    ...posterInfo,
  };

  return { ok: true, media, kind: validation.kind };
}

type UploadOneResult =
  { readonly ok: true; readonly key: string } | { readonly ok: false; readonly error: AttachMediaError };

/**
 * Ask for one upload URL, upload one blob, retry once on an expired presign
 * (NFR-8: 5 minutes is not always enough on a slow connection) by asking for
 * a fresh URL and trying again — never by failing the message.
 */
async function uploadOne(
  chatService: Pick<ChatService, 'getMediaUploadUrl'>,
  conversationId: string,
  descriptor: { readonly type: string; readonly size: number },
  blob: Blob,
  filename: string,
  onProgress: ((progress: UploadProgress) => void) | undefined,
  deps: AttachMediaDeps,
): Promise<UploadOneResult> {
  const first = await chatService.getMediaUploadUrl(conversationId, {
    contentType: descriptor.type,
    sizeBytes: descriptor.size,
    filename,
  });
  if (!first.ok) return { ok: false, error: { step: 'upload-url', error: first.error } };

  const attempt = await tryUpload(deps, first.value, blob, filename, onProgress);
  if (attempt.ok) return { ok: true, key: first.value.key };
  if (!attempt.error.expired) return { ok: false, error: { step: 'upload', error: attempt.error } };

  // Expired mid-upload: ask once more, with the same content type, size and
  // filename, and try exactly once more. A second expiry is treated as a
  // real failure rather than retried forever.
  const second = await chatService.getMediaUploadUrl(conversationId, {
    contentType: descriptor.type,
    sizeBytes: descriptor.size,
    filename,
  });
  if (!second.ok) return { ok: false, error: { step: 'upload-url', error: second.error } };

  const retry = await tryUpload(deps, second.value, blob, filename, onProgress);
  if (retry.ok) return { ok: true, key: second.value.key };
  return { ok: false, error: { step: 'upload', error: retry.error } };
}

async function tryUpload(
  deps: AttachMediaDeps,
  target: MediaUploadUrlResponse,
  blob: Blob,
  filename: string,
  onProgress: ((progress: UploadProgress) => void) | undefined,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: UploadError }> {
  try {
    await deps.upload(target, blob, filename, onProgress);
    return { ok: true };
  } catch (cause) {
    return { ok: false, error: cause instanceof UploadError ? cause : new UploadError(0, String(cause)) };
  }
}
