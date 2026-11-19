import type { MediaDto } from '@chat/contract/api/message';
import { apiErrorText } from '@web/api';
import type { FailureText } from '@web/shared/i18n';
import type { ChatService } from '@web/modules/chat/services';
import { stripMimeParams, validateVoiceMedia, voiceFilename } from '@web/modules/chat/model/voice-media';
import type { AttachMediaDeps } from './attachMedia';
import { attachMedia } from './attachMedia';
import type { UploadProgress } from './upload';

/** What a finished recording knows about itself that the blob does not. */
export interface VoiceMeta {
  /** The recorder's own clock, in whole milliseconds — never the file's metadata. */
  readonly durationMs: number;
  /** 40..64 integers 0..255, taken live while recording. */
  readonly peaks: readonly number[];
}

export type VoiceUploadResult =
  { readonly ok: true; readonly media: MediaDto } | { readonly ok: false; readonly failure: FailureText };

/**
 * A recording → the `media` block of a voice message (FR-5.14, D-166), through
 * the same pipeline as a photo: `attachMedia` validates against `MEDIA_LIMITS`,
 * asks for a presigned POST, uploads straight to S3 (and asks once more if the
 * presign expired mid-upload). Nothing about the upload is voice-specific except
 * three things done here:
 *
 * 1. **The content type is bare.** `MediaRecorder` reports `audio/webm;codecs=opus`;
 *    the presign pins `Content-Type` as an exact form field and the server's
 *    allow-list holds `audio/webm`, so the parameter is stripped from both the
 *    upload-URL request and the POST by re-wrapping the bytes in a `File` of the bare type.
 * 2. **The numbers are checked first**, with the server's own rules, so a message
 *    the server would refuse never spends an upload.
 * 3. **`durationMs` and `peaks` ride in the block.** They come from the recorder,
 *    not the file.
 *
 * The blob is only read, never consumed: a failed upload leaves it with the
 * caller, and Retry calls this again with the same one.
 */
export async function uploadVoice(
  chatService: Pick<ChatService, 'getMediaUploadUrl'>,
  conversationId: string,
  blob: Blob,
  meta: VoiceMeta,
  onProgress?: (progress: UploadProgress) => void,
  deps?: AttachMediaDeps,
): Promise<VoiceUploadResult> {
  const contentType = stripMimeParams(blob.type);
  const durationMs = Math.round(meta.durationMs);
  if (contentType === '' || !validateVoiceMedia(durationMs, meta.peaks).ok) {
    return { ok: false, failure: { key: 'voice.error.invalid' } };
  }

  const file = new File([blob], voiceFilename(contentType), { type: contentType });
  // The upload-URL request carries the length too, so the server can refuse an over-long take before it signs anything.
  const withDuration: Pick<ChatService, 'getMediaUploadUrl'> = {
    getMediaUploadUrl: (id, request) => chatService.getMediaUploadUrl(id, { ...request, durationMs }),
  };
  const result = await attachMedia(withDuration, conversationId, file, onProgress, deps);

  if (!result.ok) {
    switch (result.error.step) {
      case 'validate':
        return { ok: false, failure: { key: 'voice.error.invalid' } };
      case 'upload-url':
        return { ok: false, failure: apiErrorText(result.error.error) };
      case 'poster':
      case 'upload':
        return { ok: false, failure: { key: 'attach.uploadFailed' } };
    }
  }
  if (result.kind !== 'audio') return { ok: false, failure: { key: 'voice.error.invalid' } };

  return { ok: true, media: { ...result.media, durationMs, peaks: meta.peaks } };
}
