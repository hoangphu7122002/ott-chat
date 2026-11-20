import { ok, type AppError, type Clock, type RateLimiter, type Result } from '@ott/kernel';
import {
  NO_PREVIEW_TTL_MS,
  PREVIEW_TTL_MS,
  parseLinkTarget,
  parsePageMetadata,
  type PageMetadata,
} from '@chat/domain/link-preview.js';
import type { LinkPreviewDto } from '@chat/contract/api/link-preview.js';
import type { LinkPageFetcher, LinkPreviewCache } from './ports.js';
import { ChatRate, takeRate } from './rate-rules.js';

export interface GetLinkPreviewInput {
  readonly callerId: string;
  readonly url: string;
}

/**
 * FR-5.16, D-178: the card for a URL. Called **lazily by the client when it renders
 * a text message** (not on send): the server then holds nothing about a message and
 * the cache, keyed by URL, means a link posted to a group of 200 is fetched once.
 *
 * ```
 * normalise (400 if not http(s) / credentials / odd port)
 *   → cache hit?  answer, no fetch, no rate cost
 *   → per-user rate limit      only a fetch is counted
 *   → SSRF-safe fetch → parse → cache (24 h; "no card" for 1 h) → answer
 * ```
 *
 * Any authenticated user may ask for any public URL: it is not tied to a message
 * the caller can read, because tying it would need the message id on every call
 * for no gain — what is returned is what the caller could open in a browser, minus
 * images, through a fetcher that refuses private addresses.
 *
 * A failed cache write never fails the request: the card was got, and the next
 * caller merely fetches again.
 */
export const getLinkPreview = async (
  ports: {
    fetcher: LinkPageFetcher;
    cache: LinkPreviewCache;
    limiter?: RateLimiter | undefined;
    clock: Clock;
  },
  input: GetLinkPreviewInput,
): Promise<Result<LinkPreviewDto | null, AppError>> => {
  const target = parseLinkTarget(input.url);
  if (!target.ok) return target;
  const { href, hostname } = target.value;
  const now = ports.clock.now();

  const cached = await ports.cache.find(href, now);
  if (cached.ok && cached.value !== null) {
    return ok(cached.value.status === 'ok' ? toDto(href, hostname, cached.value.metadata) : null);
  }

  const limited = await takeRate(ports.limiter, ChatRate.linkPreview, input.callerId);
  if (!limited.ok) return limited;

  const page = await ports.fetcher.fetchHtml(href);
  if (!page.ok) return page;

  const metadata: PageMetadata = page.value === null ? {} : parsePageMetadata(page.value.html);
  const dto = toDto(href, hostname, metadata);

  const finished = ports.clock.now();
  await ports.cache
    .save(
      href,
      dto === null ? { status: 'none' } : { status: 'ok', metadata },
      finished,
      new Date(finished.getTime() + (dto === null ? NO_PREVIEW_TTL_MS : PREVIEW_TTL_MS)),
    )
    .catch(() => undefined);

  return ok(dto);
};

/** A card needs something to show: a title, or at least a description (then the site stands in for the title). */
const toDto = (href: string, hostname: string, metadata: PageMetadata): LinkPreviewDto | null => {
  const title =
    metadata.title ?? (metadata.description === undefined ? undefined : (metadata.siteName ?? hostname));
  if (title === undefined) return null;
  return {
    url: href,
    host: hostname,
    title,
    ...(metadata.description === undefined ? {} : { description: metadata.description }),
    ...(metadata.siteName === undefined ? {} : { siteName: metadata.siteName }),
  };
};
