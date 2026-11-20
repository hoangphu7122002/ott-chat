import { describe, expect, it, vi } from 'vitest';
import type { LinkPreviewDto } from '@chat/contract/api/link-preview';
import { createLinkPreviewCache } from './link-preview-cache';

const preview: LinkPreviewDto = { url: 'https://example.com/', host: 'example.com', title: 'Example' };

describe('createLinkPreviewCache', () => {
  it('shares one request between concurrent askers and then remembers it', async () => {
    const cache = createLinkPreviewCache();
    const fetcher = vi.fn().mockResolvedValue(preview);
    const [a, b] = await Promise.all([
      cache.load('https://example.com/', fetcher),
      cache.load('https://example.com/', fetcher),
    ]);
    expect(a).toBe(preview);
    expect(b).toBe(preview);
    await cache.load('https://example.com/', fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.peek('https://example.com/')).toBe(preview);
  });

  it('never asks again after a null answer', async () => {
    const cache = createLinkPreviewCache();
    const fetcher = vi.fn().mockResolvedValue(null);
    await cache.load('https://x.test/', fetcher);
    await cache.load('https://x.test/', fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(cache.peek('https://x.test/')).toBeNull();
  });

  it('treats a failure as null and does not retry it', async () => {
    const cache = createLinkPreviewCache();
    const fetcher = vi.fn().mockRejectedValue(new Error('network'));
    expect(await cache.load('https://x.test/', fetcher)).toBeNull();
    await cache.load('https://x.test/', fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('peek is undefined before anything was asked', () => {
    expect(createLinkPreviewCache().peek('https://x.test/')).toBeUndefined();
  });
});
