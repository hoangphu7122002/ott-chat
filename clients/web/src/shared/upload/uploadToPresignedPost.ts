/**
 * POSTs a small blob to an S3 presigned POST (D-122) — avatars, profile and
 * group alike. The bytes go straight to S3, never through this app's API.
 *
 * `fetch`, not `XMLHttpRequest`: an avatar is at most `AVATAR_MAX_BYTES`
 * (512 KB), so there is no progress bar to feed. Chat attachments, which are
 * large, keep `modules/chat/media/upload.ts` and its progress events.
 *
 * Resolves `{ ok: false, status }` rather than throwing: `403` is S3's answer
 * to an expired or mismatched policy (ask for a new URL and retry), `0` means
 * the request never got an answer.
 */
export type UploadResult = { readonly ok: true } | { readonly ok: false; readonly status: number };

export type FetchLike = (
  url: string,
  init: { method: 'POST'; body: FormData },
) => Promise<{ ok: boolean; status: number }>;

export async function uploadToPresignedPost(
  url: string,
  fields: Readonly<Record<string, string>>,
  blob: Blob,
  fetchImpl: FetchLike = (target, init) => fetch(target, init),
): Promise<UploadResult> {
  const form = new FormData();
  // Policy fields first: S3 stops reading at the first file part.
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  form.append('file', blob);

  try {
    const response = await fetchImpl(url, { method: 'POST', body: form });
    return response.ok ? { ok: true } : { ok: false, status: response.status };
  } catch {
    return { ok: false, status: 0 };
  }
}
