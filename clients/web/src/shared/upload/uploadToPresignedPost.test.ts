import { describe, expect, it } from 'vitest';
import { uploadToPresignedPost } from './uploadToPresignedPost';
import type { FetchLike } from './uploadToPresignedPost';

function recordingFetch(answer: { ok: boolean; status: number } | Error) {
  const calls: Array<{ url: string; method: string; body: FormData }> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body });
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { calls, fetchImpl };
}

describe('uploadToPresignedPost', () => {
  it('POSTs the policy fields, in order, before the file part', async () => {
    const { calls, fetchImpl } = recordingFetch({ ok: true, status: 204 });
    const blob = new Blob(['x'], { type: 'image/webp' });

    const result = await uploadToPresignedPost(
      'https://bucket.example/',
      { key: 'avatars/users/me/1.webp', 'Content-Type': 'image/webp', Policy: 'p' },
      blob,
      fetchImpl,
    );

    expect(result).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://bucket.example/');
    expect(calls[0]!.method).toBe('POST');
    const names = [...calls[0]!.body.keys()];
    expect(names).toEqual(['key', 'Content-Type', 'Policy', 'file']);
    expect(calls[0]!.body.get('key')).toBe('avatars/users/me/1.webp');
    expect(calls[0]!.body.get('file')).toBeInstanceOf(Blob);
  });

  it('reports S3’s status when it refuses — 403 is an expired policy, worth a new URL', async () => {
    const { fetchImpl } = recordingFetch({ ok: false, status: 403 });

    const result = await uploadToPresignedPost('https://bucket.example/', {}, new Blob(['x']), fetchImpl);

    expect(result).toEqual({ ok: false, status: 403 });
  });

  it('reports status 0 when the request never got an answer', async () => {
    const { fetchImpl } = recordingFetch(new TypeError('Failed to fetch'));

    const result = await uploadToPresignedPost('https://bucket.example/', {}, new Blob(['x']), fetchImpl);

    expect(result).toEqual({ ok: false, status: 0 });
  });
});
