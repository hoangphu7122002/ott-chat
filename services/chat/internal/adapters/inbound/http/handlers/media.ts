import type { HttpResponse } from '@ott/platform/http';
import { notImplemented } from './not-implemented.js';

/**
 * Media upload and viewing URLs — **release #6 owns this file**.
 *
 * The routes are declared in `../routes.ts` already, so the contract is visible
 * and a client can be built against it before the server answers.
 *
 * What these will do (see `docs/plan/release-6-media.md`):
 *
 * - `POST /conversations/:id/media/upload-url` — a presigned POST, valid 5
 *   minutes (NFR-8), with a `content-length-range`, an allowed `Content-Type`,
 *   and a key under `uploads/<callerId>/` so D-53's prefix check can hold
 * - `GET /conversations/:id/media/:key/view-url` — a **CloudFront-signed** URL
 *   valid 1–2 hours (D-50). Not an S3 presigned GET: a browser plays video with
 *   range requests across the whole session, and a 5-minute URL 403s at minute
 *   six
 *
 * Neither ever streams bytes through this function. A 25 MB video through a
 * Lambda is minutes of billed time and a timeout waiting to happen, to move
 * bytes the browser could send to S3 itself.
 */
export async function postMediaUploadUrl(): Promise<HttpResponse> {
  return notImplemented('release #6', 'media upload URL');
}

export async function getMediaViewUrl(): Promise<HttpResponse> {
  return notImplemented('release #6', 'media view URL');
}
