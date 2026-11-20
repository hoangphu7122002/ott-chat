import { describe, expect, it } from 'vitest';
import {
  appError,
  err,
  ErrorCode,
  fixedClock,
  ok,
  type AppError,
  type RateLimiter,
  type Result,
} from '@ott/kernel';
import { getLinkPreview } from '@chat/application/get-link-preview.js';
import type {
  CachedLinkPreview,
  FetchedPage,
  LinkPageFetcher,
  LinkPreviewCache,
} from '@chat/application/ports.js';
import { NO_PREVIEW_TTL_MS, PREVIEW_TTL_MS } from '@chat/domain/link-preview.js';

const NOW = new Date('2026-06-01T10:00:00Z');

class FakeCache implements LinkPreviewCache {
  readonly rows = new Map<string, { value: CachedLinkPreview; expiresAt: Date }>();
  saves: { url: string; expiresAt: Date }[] = [];
  failSave = false;

  async find(url: string, now: Date): Promise<Result<CachedLinkPreview | null, AppError>> {
    const row = this.rows.get(url);
    return ok(row === undefined || row.expiresAt.getTime() <= now.getTime() ? null : row.value);
  }
  async save(
    url: string,
    value: CachedLinkPreview,
    _now: Date,
    expiresAt: Date,
  ): Promise<Result<void, AppError>> {
    if (this.failSave) return err(appError(ErrorCode.Internal, 'db down'));
    this.rows.set(url, { value, expiresAt });
    this.saves.push({ url, expiresAt });
    return ok(undefined);
  }
}

class FakeFetcher implements LinkPageFetcher {
  readonly calls: string[] = [];
  constructor(private readonly answer: FetchedPage | null | AppError) {}
  async fetchHtml(url: string): Promise<Result<FetchedPage | null, AppError>> {
    this.calls.push(url);
    if (this.answer !== null && 'code' in this.answer) return err(this.answer);
    return ok(this.answer);
  }
}

const page = (html: string): FetchedPage => ({ html, finalUrl: 'https://example.com/' });
const PAGE = page(
  '<head><meta property="og:title" content="Example"><meta property="og:description" content="A page"><meta property="og:site_name" content="Ex"><meta property="og:image" content="https://cdn.example/x.png"></head>',
);

const run = (
  over: { fetcher?: LinkPageFetcher; cache?: LinkPreviewCache; limiter?: RateLimiter; url?: string } = {},
) =>
  getLinkPreview(
    {
      fetcher: over.fetcher ?? new FakeFetcher(PAGE),
      cache: over.cache ?? new FakeCache(),
      limiter: over.limiter,
      clock: fixedClock(NOW),
    },
    { callerId: 'u1', url: over.url ?? 'https://Example.com/post#frag' },
  );

describe('getLinkPreview (FR-5.16, D-178)', () => {
  it('fetches, parses and answers a card with no image', async () => {
    const fetcher = new FakeFetcher(PAGE);
    const result = await run({ fetcher });
    expect(result).toEqual({
      ok: true,
      value: {
        url: 'https://example.com/post',
        host: 'example.com',
        title: 'Example',
        description: 'A page',
        siteName: 'Ex',
      },
    });
    expect(fetcher.calls).toEqual(['https://example.com/post']);
    expect(JSON.stringify(result)).not.toContain('cdn.example');
  });

  it('caches by normalised URL for 24 h: the second ask costs no fetch and no rate unit', async () => {
    const cache = new FakeCache();
    const fetcher = new FakeFetcher(PAGE);
    let taken = 0;
    const limiter: RateLimiter = { take: async () => (taken++, ok(undefined)) };

    const first = await run({ cache, fetcher, limiter });
    const second = await run({ cache, fetcher, limiter, url: 'https://example.com/post#other-fragment' });
    expect(second).toEqual(first);
    expect(fetcher.calls).toHaveLength(1);
    expect(taken).toBe(1);
    expect(cache.saves[0]?.expiresAt.getTime()).toBe(NOW.getTime() + PREVIEW_TTL_MS);
  });

  it('caches "no card" for an hour, so a dead link is not fetched for every reader', async () => {
    const cache = new FakeCache();
    const fetcher = new FakeFetcher(null);
    expect(await run({ cache, fetcher })).toEqual({ ok: true, value: null });
    expect(await run({ cache, fetcher })).toEqual({ ok: true, value: null });
    expect(fetcher.calls).toHaveLength(1);
    expect(cache.saves[0]?.expiresAt.getTime()).toBe(NOW.getTime() + NO_PREVIEW_TTL_MS);
  });

  it('a page with nothing to show is "no card", and a description alone gets the site as title', async () => {
    expect(await run({ fetcher: new FakeFetcher(page('<head></head>')) })).toEqual({ ok: true, value: null });
    const descOnly = await run({
      fetcher: new FakeFetcher(page('<head><meta name="description" content="Only this"></head>')),
    });
    expect(descOnly.ok && descOnly.value).toMatchObject({ title: 'example.com', description: 'Only this' });
  });

  it('refuses a URL that is not http(s) or carries credentials with INVALID, before any lookup or limit', async () => {
    const cache = new FakeCache();
    const fetcher = new FakeFetcher(PAGE);
    let taken = 0;
    const limiter: RateLimiter = { take: async () => (taken++, ok(undefined)) };
    for (const url of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'ftp://example.com',
      'http://u:p@example.com',
      'nope',
      '',
    ]) {
      const result = await run({ cache, fetcher, limiter, url });
      expect(!result.ok && result.error.code).toBe(ErrorCode.Invalid);
    }
    expect(fetcher.calls).toHaveLength(0);
    expect(taken).toBe(0);
  });

  it('is rate limited per user — only a fetch counts, and nothing is fetched or cached when refused', async () => {
    const cache = new FakeCache();
    const fetcher = new FakeFetcher(PAGE);
    const limiter: RateLimiter = {
      take: async (rule) => {
        expect(rule).toBe('chat.linkPreview');
        return err(appError(ErrorCode.RateLimited, 'slow down', { retryAfterSec: 7 }));
      },
    };
    const result = await run({ cache, fetcher, limiter });
    expect(!result.ok && result.error).toMatchObject({
      code: ErrorCode.RateLimited,
      detail: { retryAfterSec: 7 },
    });
    expect(fetcher.calls).toHaveLength(0);
    expect(cache.saves).toHaveLength(0);
  });

  it('a cached answer is served even when the user is over their limit (a hit costs nothing)', async () => {
    const cache = new FakeCache();
    await run({ cache });
    const limiter: RateLimiter = { take: async () => err(appError(ErrorCode.RateLimited, 'no')) };
    const again = await run({ cache, limiter });
    expect(again.ok && again.value?.title).toBe('Example');
  });

  it('answers the card even when the cache cannot be written', async () => {
    const cache = new FakeCache();
    cache.failSave = true;
    const result = await run({ cache });
    expect(result.ok && result.value?.title).toBe('Example');
  });

  it('passes a fetcher defect through as an error', async () => {
    const result = await run({ fetcher: new FakeFetcher(appError(ErrorCode.Internal, 'boom')) });
    expect(!result.ok && result.error.code).toBe(ErrorCode.Internal);
  });

  it('the card is plain text even if the page tried markup', async () => {
    const hostile = page(
      '<head><meta property="og:title" content="&lt;script&gt;alert(1)&lt;/script&gt;Hi"><meta property="og:description" content="<img src=x onerror=alert(1)>desc"></head>',
    );
    const result = await run({ fetcher: new FakeFetcher(hostile) });
    expect(result.ok && result.value).not.toBeNull();
    const text = JSON.stringify(result.ok && result.value);
    expect(text).not.toMatch(/[<>]/);
  });
});
