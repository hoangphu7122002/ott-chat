import type { MediaUploadUrlResponse } from '@chat/contract/api/media';

/**
 * Raised when the upload leg itself fails. `expired` is the one case a caller
 * should react to differently: a presigned POST is only valid for
 * `MEDIA_URL_TTL_SECONDS.upload` (5 minutes, NFR-8), and a large file on a
 * slow connection can outlive its own URL. S3 answers an expired or otherwise
 * invalid POST policy with `403 Forbidden` — the recovery is to ask for
 * another upload URL and retry, not to fail the message (ticket #45 §2).
 */
export class UploadError extends Error {
  constructor(
    readonly status: number,
    message = `upload failed with status ${status}`,
  ) {
    super(message);
    this.name = 'UploadError';
  }

  get expired(): boolean {
    return this.status === 403;
  }
}

export interface UploadProgress {
  readonly loadedBytes: number;
  readonly totalBytes: number;
}

/**
 * Uploads a file straight to S3 with a presigned POST (ticket #45 §2) — never
 * through this app's own API, which is the entire reason release #6 exists
 * (a 25 MB video through a Lambda is minutes of billed time to move bytes the
 * browser could send itself).
 *
 * **`XMLHttpRequest`, not `fetch`** — deliberately. `fetch` has no upload
 * progress event; only `XMLHttpRequest.upload.onprogress` reports one, and the
 * whole reason this shape exists is that the file is large enough for
 * progress to matter. Do not "modernise" this to `fetch` — it would silently
 * delete the progress bar.
 *
 * `xhrFactory` is the seam a test uses to fake the request/response without a
 * real network call; it defaults to the real `XMLHttpRequest` in the browser.
 */
export function uploadToS3(
  target: Pick<MediaUploadUrlResponse, 'url' | 'fields'>,
  file: Blob,
  filename: string,
  onProgress?: (progress: UploadProgress) => void,
  xhrFactory: () => XMLHttpRequest = () => new XMLHttpRequest(),
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = xhrFactory();
    const formData = new FormData();
    // S3's presigned-POST fields must precede the file field in the form —
    // AWS reads the policy fields in order and stops at the first file part.
    for (const [key, value] of Object.entries(target.fields)) formData.append(key, value);
    formData.append('file', file, filename);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.({ loadedBytes: event.loaded, totalBytes: event.total });
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new UploadError(xhr.status));
    };
    // A network failure never reaches `onload` at all (NFR-8's "campus wifi"
    // case) — status 0 is not a real HTTP status, but distinguishes this from
    // any S3 status code, including 403.
    xhr.onerror = () => reject(new UploadError(0, 'network error during upload'));

    xhr.open('POST', target.url);
    xhr.send(formData);
  });
}
