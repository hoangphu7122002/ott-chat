import { type AppError, type Result, err, invalid, ok } from '@ott/kernel';

/**
 * Link preview rules (FR-5.16, D-178, GLOSSARY "Link preview"): which URL may be
 * fetched, and how a fetched page becomes a card. Pure — no I/O. Where the page
 * comes from, and which address may be connected to, are the adapter's business
 * (`adapters/outbound/link-preview/`) and `domain/ip-address.ts`.
 */

export const LINK_URL_MAX_CHARS = 2048;
export const TITLE_MAX_CHARS = 200;
export const DESCRIPTION_MAX_CHARS = 300;
export const SITE_NAME_MAX_CHARS = 80;

/** How long an answer is kept (D-178): a page changes slowly, a dead link may come back. */
export const PREVIEW_TTL_MS = 24 * 60 * 60 * 1000;
export const NO_PREVIEW_TTL_MS = 60 * 60 * 1000;

/** The only ports a preview is fetched from; a redirect to anything else is refused. */
const ALLOWED_PORTS: ReadonlySet<string> = new Set(['', '80', '443']);

export interface LinkTarget {
  /** Normalised, no fragment, no credentials: the one string that is cached and fetched. */
  readonly href: string;
  readonly protocol: 'http:' | 'https:';
  /** As `URL.hostname` spells it (lowercase, IDNA-encoded; an IPv6 literal keeps its brackets). */
  readonly hostname: string;
}

/**
 * The URL a client asked for, or why it will not be fetched. Only `http` and
 * `https`, no credentials in the URL, port 80 or 443, at most 2048 characters.
 * The WHATWG parser has already turned `0x7f.1`, `2130706433` and `0177.0.0.1`
 * into `127.0.0.1` by the time `hostname` is read, so the address check that
 * follows sees the real number.
 *
 * Used for the URL a client submits **and for every redirect target**: a
 * `Location: file:///etc/passwd` or `http://localhost:8080/` is refused by the
 * same rule that refuses it as a first request.
 */
export const parseLinkTarget = (raw: string): Result<LinkTarget, AppError> => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return err(invalid('url must not be empty'));
  if (trimmed.length > LINK_URL_MAX_CHARS)
    return err(invalid(`url is longer than ${LINK_URL_MAX_CHARS} characters`));
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return err(invalid('url is not a valid URL'));
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return err(invalid('only http and https links have a preview'));
  }
  if (url.username !== '' || url.password !== '')
    return err(invalid('a url with credentials has no preview'));
  if (url.hostname === '') return err(invalid('url has no host'));
  if (!ALLOWED_PORTS.has(url.port)) return err(invalid('only ports 80 and 443 have a preview'));
  url.hash = '';
  return ok({ href: url.href, protocol: url.protocol, hostname: url.hostname });
};

/** What a page said about itself, as plain text. */
export interface PageMetadata {
  readonly title?: string;
  readonly description?: string;
  readonly siteName?: string;
}

// ─── text hygiene ───────────────────────────────────────────────────────────────────────────────

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  copy: '©',
};

const decodeEntities = (text: string): string =>
  text.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,8});/g, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code =
        body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code)
        : '';
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });

/**
 * C0/C1 controls, the bidirectional overrides and isolates (a title that flips
 * the text around it is a spoofing tool), zero-width and line-separator characters.
 */
const UNWANTED = new RegExp(
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  '[\\u0000-\\u001f\\u007f-\\u009f\\u00ad\\u061c\\u180e\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\ufeff\\ufff9-\\ufffb]',
  'g',
);

/**
 * Page text to what a card may carry: entities decoded, any tag-like text removed,
 * unwanted characters dropped, whitespace collapsed, cut to `max` characters (not
 * UTF-16 units, so no surrogate pair is split). The result is **plain text, never
 * markup**: clients render it as text, and this removes anything that would read
 * as a tag even if one did not.
 */
export const cleanText = (raw: string, max: number): string => {
  const decoded = decodeEntities(raw)
    .replace(/<[^>]*>?/g, ' ')
    .replace(UNWANTED, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const characters = [...decoded];
  return characters.length <= max
    ? decoded
    : `${characters
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`;
};

// ─── a small, tolerant head parser ──────────────────────────────────────────────────────────────

const ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

const attributesOf = (tag: string): Map<string, string> => {
  const attributes = new Map<string, string>();
  for (const match of tag.matchAll(ATTRIBUTE)) {
    const name = match[1]?.toLowerCase();
    if (name === undefined || attributes.has(name)) continue; // the first one wins, as in a browser
    attributes.set(name, match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attributes;
};

/**
 * Open Graph, Twitter card, `<meta name="description">` and `<title>` from the
 * start of a page — nothing else, and nothing executed. Not an HTML parser: it
 * reads `<meta …>` and `<title>` tags in the head (scripts, styles, comments and
 * everything from `<body` on are ignored), which is all a card needs and cannot be
 * made to do more. Preference: `og:` over `twitter:` over the plain tag.
 */
export const parsePageMetadata = (html: string): PageMetadata => {
  const end = html.search(/<body[\s>]/i);
  const head = (end === -1 ? html : html.slice(0, end))
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<script[\s\S]*?(?:<\/script\s*>|$)/gi, ' ')
    .replace(/<style[\s\S]*?(?:<\/style\s*>|$)/gi, ' ');

  const meta = new Map<string, string>();
  for (const match of head.matchAll(/<meta\b([^>]*)>/gi)) {
    const attributes = attributesOf(match[1] ?? '');
    const key = (attributes.get('property') ?? attributes.get('name') ?? '').toLowerCase();
    const content = attributes.get('content');
    if (key !== '' && content !== undefined && !meta.has(key)) meta.set(key, content);
  }
  const titleTag = /<title\b[^>]*>([\s\S]*?)(?:<\/title\s*>|$)/i.exec(head)?.[1];

  const pick = (...keys: string[]): string | undefined => {
    for (const key of keys) if (meta.has(key)) return meta.get(key);
    return undefined;
  };

  const title = cleanText(pick('og:title', 'twitter:title') ?? titleTag ?? '', TITLE_MAX_CHARS);
  const description = cleanText(
    pick('og:description', 'twitter:description', 'description') ?? '',
    DESCRIPTION_MAX_CHARS,
  );
  const siteName = cleanText(pick('og:site_name') ?? '', SITE_NAME_MAX_CHARS);
  return {
    ...(title === '' ? {} : { title }),
    ...(description === '' ? {} : { description }),
    ...(siteName === '' ? {} : { siteName }),
  };
};
