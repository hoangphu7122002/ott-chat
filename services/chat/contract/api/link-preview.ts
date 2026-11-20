/**
 * Link preview (FR-5.16, D-178). `POST /api/v1/link-preview` — the server fetches
 * a page on the caller's behalf and answers a card. The client never fetches a
 * third-party page itself (it would reveal the reader's address to it) and never
 * loads an image from one: the card has no image (D-178).
 */
export interface LinkPreviewRequest {
  readonly url: string;
}

export interface LinkPreviewDto {
  /** The URL that was asked for, normalised. Open this, not anything the page said. */
  readonly url: string;
  /** Host of `url`, for display. */
  readonly host: string;
  /** Plain text, at most 200 characters. Never markup. */
  readonly title: string;
  /** Plain text, at most 300 characters. */
  readonly description?: string;
  /** `og:site_name`, plain text, at most 80 characters. */
  readonly siteName?: string;
}

/**
 * `preview` is `null` for every way a page can fail to yield a card — blocked
 * address, unreachable, too slow, too big, not HTML, nothing to show — so the
 * answer cannot be used to probe the network behind the function. A malformed or
 * non-http(s) URL is a 400 instead: that is the caller's mistake, not the page's.
 */
export interface LinkPreviewResponse {
  readonly preview: LinkPreviewDto | null;
}

export const LINK_PREVIEW_URL_MAX_CHARS = 2048;
