// Run: pnpm exec vitest run clients/web/src/modules/chat/media/upload.test.ts
// upload.ts imports @chat/contract/api/media only as a type (erased at compile
// time), and `FormData` is a Node 18+ global — no jsdom, no alias resolution
// needed, so unlike validateAttachment.test.ts this one runs bare. It is still
// not part of `make ci` (issue #24 — no committed config's `include` reaches
// clients/web/src/modules/chat/**), so run it by hand to prove it green.
import { describe, expect, it, vi } from 'vitest';
import { UploadError, uploadToS3 } from './upload';

/**
 * A fake `XMLHttpRequest` — just enough surface for `uploadToS3` to drive:
 * `open`, `send`, `upload.onprogress`, `onload`, `onerror`, `status`. Real
 * network behaviour is simulated by calling `respond`/`progress`/`networkError`
 * from the test, exactly the way the poster-frame test fakes `<canvas>`.
 */
class FakeXhr {
  status = 0;
  upload: { onprogress: ((event: ProgressEvent) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  openedWith: { method: string; url: string } | null = null;
  sentBody: FormData | null = null;

  open(method: string, url: string): void {
    this.openedWith = { method, url };
  }

  send(body: FormData): void {
    this.sentBody = body;
  }

  respond(status: number): void {
    this.status = status;
    this.onload?.();
  }

  progress(loaded: number, total: number): void {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total } as ProgressEvent);
  }

  networkError(): void {
    this.onerror?.();
  }
}

const TARGET = {
  url: 'https://bucket.s3.amazonaws.com/',
  fields: { key: 'uploads/me/abc', policy: 'p', signature: 's' },
};

describe('uploadToS3', () => {
  it('POSTs to the presigned url, with every field before the file part', async () => {
    let created: FakeXhr | null = null;
    const factory = () => {
      created = new FakeXhr();
      return created as unknown as XMLHttpRequest;
    };

    const promise = uploadToS3(TARGET, new Blob(['bytes']), 'photo.png', undefined, factory);
    expect(created).not.toBeNull();
    const xhr = created as unknown as FakeXhr;
    expect(xhr.openedWith).toEqual({ method: 'POST', url: TARGET.url });

    const body = xhr.sentBody as FormData;
    const entries = [...body.entries()].map(([name]) => name);
    // The three presign fields, in order, then 'file' last (S3 stops reading
    // the policy at the first file part).
    expect(entries).toEqual(['key', 'policy', 'signature', 'file']);

    xhr.respond(204);
    await expect(promise).resolves.toBeUndefined();
  });

  it('reports progress as it happens, not only at the end', async () => {
    let created: FakeXhr | null = null;
    const factory = () => {
      created = new FakeXhr();
      return created as unknown as XMLHttpRequest;
    };
    const onProgress = vi.fn();

    const promise = uploadToS3(TARGET, new Blob(['bytes']), 'video.mp4', onProgress, factory);
    const xhr = created as unknown as FakeXhr;

    xhr.progress(1000, 4000);
    xhr.progress(4000, 4000);
    xhr.respond(204);
    await promise;

    expect(onProgress).toHaveBeenNthCalledWith(1, { loadedBytes: 1000, totalBytes: 4000 });
    expect(onProgress).toHaveBeenNthCalledWith(2, { loadedBytes: 4000, totalBytes: 4000 });
  });

  it('rejects with UploadError(status) on a non-2xx response', async () => {
    let created: FakeXhr | null = null;
    const factory = () => {
      created = new FakeXhr();
      return created as unknown as XMLHttpRequest;
    };

    const promise = uploadToS3(TARGET, new Blob(['bytes']), 'doc.pdf', undefined, factory);
    const xhr = created as unknown as FakeXhr;
    xhr.respond(500);

    await expect(promise).rejects.toBeInstanceOf(UploadError);
  });

  it('marks a 403 as expired — the presign died mid-upload (NFR-8), so the caller should re-ask, not fail the message', async () => {
    let created: FakeXhr | null = null;
    const factory = () => {
      created = new FakeXhr();
      return created as unknown as XMLHttpRequest;
    };

    const promise = uploadToS3(TARGET, new Blob(['bytes']), 'video.mp4', undefined, factory);
    const xhr = created as unknown as FakeXhr;
    xhr.respond(403);

    const error = await promise.catch((e: unknown) => e as UploadError);
    expect(error).toBeInstanceOf(UploadError);
    expect((error as UploadError).expired).toBe(true);
  });

  it('a 500 is not expired — retrying with the same URL is pointless, but it is not an expiry either', async () => {
    let created: FakeXhr | null = null;
    const factory = () => {
      created = new FakeXhr();
      return created as unknown as XMLHttpRequest;
    };

    const promise = uploadToS3(TARGET, new Blob(['bytes']), 'video.mp4', undefined, factory);
    const xhr = created as unknown as FakeXhr;
    xhr.respond(500);

    const error = await promise.catch((e: unknown) => e as UploadError);
    expect((error as UploadError).expired).toBe(false);
  });

  it('rejects with UploadError on a network failure (campus wifi, NFR-8), never a raw exception', async () => {
    let created: FakeXhr | null = null;
    const factory = () => {
      created = new FakeXhr();
      return created as unknown as XMLHttpRequest;
    };

    const promise = uploadToS3(TARGET, new Blob(['bytes']), 'video.mp4', undefined, factory);
    const xhr = created as unknown as FakeXhr;
    xhr.networkError();

    const error = await promise.catch((e: unknown) => e as UploadError);
    expect(error).toBeInstanceOf(UploadError);
    expect((error as UploadError).expired).toBe(false);
  });
});
