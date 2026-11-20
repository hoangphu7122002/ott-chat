import type { LinkPreviewDto } from '@chat/contract/api/link-preview';

/**
 * One request per URL per session (D-178). Everything is remembered, a `null`
 * answer and a failure included, and never asked again: the server's `null` is
 * deliberately the same for every way a page can fail, and a retry loop on a
 * dead link would be a request per render. Concurrent askers share the one
 * in-flight request.
 */
export type LinkPreviewFetcher = (url: string) => Promise<LinkPreviewDto | null>;

export interface LinkPreviewCache {
  /** What is already known: `undefined` when never asked or still in flight. */
  peek(url: string): LinkPreviewDto | null | undefined;
  load(url: string, fetcher: LinkPreviewFetcher): Promise<LinkPreviewDto | null>;
  clear(): void;
}

export function createLinkPreviewCache(): LinkPreviewCache {
  const settled = new Map<string, LinkPreviewDto | null>();
  const inFlight = new Map<string, Promise<LinkPreviewDto | null>>();
  return {
    peek: (url) => settled.get(url),
    load: (url, fetcher) => {
      if (settled.has(url)) return Promise.resolve(settled.get(url) ?? null);
      const running = inFlight.get(url);
      if (running !== undefined) return running;
      const request = fetcher(url)
        .catch(() => null)
        .then((preview) => {
          settled.set(url, preview);
          inFlight.delete(url);
          return preview;
        });
      inFlight.set(url, request);
      return request;
    },
    clear: () => {
      settled.clear();
      inFlight.clear();
    },
  };
}
