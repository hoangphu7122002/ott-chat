import type { MessageDto } from '@chat/contract/api/message';
import { shortTime } from './message-time';
import { foldForSearch } from './search';
import type { ChatMessage } from './types';

/**
 * Looking back through one conversation (D-123, release #11 C4) — the rules
 * the gallery and search-in-conversation sections make on the client, as pure
 * functions so each is a unit test rather than a scroll reproduced by hand.
 *
 * What is deliberately **not** here: filtering out retracted or pre-join
 * messages. The server never returns them (FR-4.3, FR-5.6), and a second
 * filter on the client would only hide a server bug instead of showing it.
 */

// --- the query ---------------------------------------------------------------

/** The server's bound (`MAX_SEARCH_QUERY_LENGTH`, chat domain) — after trimming. */
export const SEARCH_QUERY_MAX = 100;

/**
 * The Links tab (FR-5.15, D-170): the server returns the messages whose body
 * holds an http(s) URL; the client pulls the URLs out to show them. The same
 * simple pattern the server filtered with, so every returned message yields at
 * least one URL. Trailing punctuation that is almost never part of a link is
 * trimmed.
 */
export function extractLinks(body: string): readonly string[] {
  const found = body.match(/https?:\/\/[^\s<>"']+/gi) ?? [];
  return found.map((url) => url.replace(/[.,;:!?)\]}]+$/, '')).filter((url) => url.length > 8);
}
/** How long typing must pause before a search is sent. */
export const SEARCH_DEBOUNCE_MS = 300;

/**
 * The query to send, or `null` for "send nothing": empty after trimming, or
 * over the server's 100 characters (which it would refuse with a 400).
 * NFC first, as the server does, so the length counts what the user sees.
 */
export function searchableQuery(raw: string): string | null {
  const text = raw.normalize('NFC').trim();
  if (text.length === 0 || text.length > SEARCH_QUERY_MAX) return null;
  return text;
}

// --- highlighting ------------------------------------------------------------

export interface HighlightRange {
  /** UTF-16 index into the original string, inclusive. */
  readonly start: number;
  /** UTF-16 index into the original string, exclusive. */
  readonly end: number;
}

export interface HighlightSegment {
  readonly text: string;
  readonly match: boolean;
}

/** The same separator the server splits a query on (`search-query.ts`). */
const TERM_SEPARATOR = /[^\p{L}\p{M}\p{N}]+/u;
const WORD_CHAR = /[\p{L}\p{M}\p{N}]/u;

/**
 * Where `query` matches inside `text`, in `text`'s own indices, so the
 * original — accents and all — is what gets drawn highlighted.
 *
 * Mirrors the server (D-123): the query splits into terms, each term is folded
 * the way `foldForSearch` folds (`tran` ≙ `Trần`, `do` ≙ `Đồ`), and a term
 * matches **the start of a word**, because the server's `tsquery` is a prefix
 * query per word. Every occurrence of every term is highlighted; overlapping
 * ranges are merged.
 *
 * The fold runs one code point at a time with an index map back to the
 * original, because folding the whole string changes its length (`ầ` is one
 * unit, `a` + two combining marks is three) and a highlight computed on the
 * folded string would land on the wrong letters.
 */
export function highlightRanges(text: string, query: string): readonly HighlightRange[] {
  const terms = foldForSearch(query)
    .split(TERM_SEPARATOR)
    .filter((term) => term.length > 0);
  if (terms.length === 0 || text.length === 0) return [];

  // folded[k] came from original [origStart[k], origEnd[k]).
  let folded = '';
  const origStart: number[] = [];
  const origEnd: number[] = [];
  let index = 0;
  for (const char of text) {
    const f = foldForSearch(char);
    for (let unit = 0; unit < f.length; unit += 1) {
      origStart.push(index);
      origEnd.push(index + char.length);
    }
    folded += f;
    index += char.length;
  }

  const ranges: HighlightRange[] = [];
  for (const term of terms) {
    let from = 0;
    for (;;) {
      const at = folded.indexOf(term, from);
      if (at === -1) break;
      from = at + 1;
      const before = at === 0 ? '' : folded.charAt(at - 1);
      if (before !== '' && WORD_CHAR.test(before)) continue;

      const start = origStart[at];
      let end = origEnd[at + term.length - 1];
      if (start === undefined || end === undefined) continue;
      // A decomposed accent (`a` + U+0302 + U+0300) folds to nothing and has no
      // folded index of its own: carry it with the letter it sits on.
      while (end < text.length) {
        const next = text.codePointAt(end);
        if (next === undefined) break;
        const nextChar = String.fromCodePoint(next);
        if (foldForSearch(nextChar) !== '') break;
        end += nextChar.length;
      }
      ranges.push({ start, end });
    }
  }

  ranges.sort((a, b) => a.start - b.start);
  const merged: HighlightRange[] = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last !== undefined && range.start <= last.end) {
      merged[merged.length - 1] = { start: last.start, end: Math.max(last.end, range.end) };
    } else {
      merged.push(range);
    }
  }
  return merged;
}

/** `text` cut into plain and highlighted runs, in order, covering all of it. */
export function highlightSegments(text: string, query: string): readonly HighlightSegment[] {
  const segments: HighlightSegment[] = [];
  let at = 0;
  for (const range of highlightRanges(text, query)) {
    if (range.start > at) segments.push({ text: text.slice(at, range.start), match: false });
    segments.push({ text: text.slice(range.start, range.end), match: true });
    at = range.end;
  }
  if (at < text.length || segments.length === 0) segments.push({ text: text.slice(at), match: false });
  return segments;
}

// --- paging ------------------------------------------------------------------

/**
 * One backwards-paged list (search results, or one gallery kind): what is
 * loaded, and the cursor for the next page. `fetched` separates "nothing asked
 * for yet" from "the server answered `nextBeforeSeq: null`".
 */
export interface PagedList {
  readonly items: readonly MessageDto[];
  readonly nextBeforeSeq: number | null;
  readonly fetched: boolean;
}

export const EMPTY_PAGED_LIST: PagedList = { items: [], nextBeforeSeq: null, fetched: false };

/**
 * The `before` for the next request: `null` for the newest page, a `seq`
 * after that, and `undefined` when there is nothing left to ask for.
 */
export function nextCursor(list: PagedList): number | null | undefined {
  if (!list.fetched) return null;
  return list.nextBeforeSeq ?? undefined;
}

/** The server has said `nextBeforeSeq: null`. */
export function isDone(list: PagedList): boolean {
  return nextCursor(list) === undefined;
}

/**
 * Folds a page answered for `requestedBefore` into `list`.
 *
 * A page is only accepted if it answers the cursor `list` is at **now**: a
 * slow response to an older request (a scroll that fired twice, a query
 * retyped) is dropped rather than appended twice or out of order. Items are
 * de-duplicated by `id` and kept newest first, by `seq`.
 */
export function appendPage(
  list: PagedList,
  requestedBefore: number | null,
  page: { readonly items: readonly MessageDto[]; readonly nextBeforeSeq: number | null },
): PagedList {
  if (nextCursor(list) !== requestedBefore) return list;
  const seen = new Set(list.items.map((item) => item.id));
  const items = [...list.items, ...page.items.filter((item) => !seen.has(item.id))].sort(
    (a, b) => b.seq - a.seq,
  );
  return { items, nextBeforeSeq: page.nextBeforeSeq, fetched: true };
}

/**
 * The Photos/Videos tab is two server lists (`kind=image`, `kind=video`)
 * drawn as one grid, newest first.
 *
 * Only items no unfetched item could come before are shown: while a stream
 * still has older pages, anything older than its cursor might yet have an item
 * from that stream land in front of it. Without this bound a grid row would
 * reshuffle under the reader's thumb when the next page arrives.
 */
export function mergedVisible(streams: readonly PagedList[]): readonly MessageDto[] {
  let bound = Number.NEGATIVE_INFINITY;
  for (const stream of streams) {
    const cursor = nextCursor(stream);
    if (cursor === undefined) continue; // exhausted: nothing more can arrive from it
    if (cursor === null) return []; // never fetched: anything could come first
    bound = Math.max(bound, cursor);
  }
  return streams
    .flatMap((stream) => stream.items)
    .filter((item) => item.seq >= bound)
    .sort((a, b) => b.seq - a.seq);
}

/**
 * Which stream to fetch next: the one whose next page is newest (the highest
 * cursor, an unfetched one first), so the visible bound above moves as far as
 * one request can move it. `-1` once every stream is exhausted.
 */
export function nextStreamToFetch(streams: readonly PagedList[]): number {
  let best = -1;
  let bestCursor = Number.NEGATIVE_INFINITY;
  streams.forEach((stream, index) => {
    const cursor = nextCursor(stream);
    if (cursor === undefined) return;
    const rank = cursor === null ? Number.POSITIVE_INFINITY : cursor;
    if (rank > bestCursor) {
      best = index;
      bestCursor = rank;
    }
  });
  return best;
}

/** Every stream has said `nextBeforeSeq: null`. */
export function allDone(streams: readonly PagedList[]): boolean {
  return streams.every(isDone);
}

// --- jump to message ---------------------------------------------------------

/**
 * What the thread must do to show message `targetSeq`, given the one message
 * list it already holds (`messagesStore`, never a second list).
 *
 * - `present` — it is loaded: scroll to it.
 * - `fetch` — it is older than anything loaded and older history exists:
 *   load the page before `beforeSeq` into the same store, then decide again.
 *   History only pages backwards, so reaching an old message is a walk back
 *   through contiguous pages — a page fetched "around" it alone would leave a
 *   hole between it and what is loaded, which the list cannot represent.
 * - `unreachable` — no history is left to load, or it falls inside what is
 *   loaded and is not there. Nothing to scroll to; the caller gives up quietly.
 */
export type JumpPlan =
  | { readonly kind: 'present' }
  | { readonly kind: 'fetch'; readonly beforeSeq: number }
  | { readonly kind: 'unreachable' };

export function planJump(
  messages: readonly ChatMessage[],
  nextBeforeSeq: number | null,
  targetSeq: number,
): JumpPlan {
  let oldest = Number.POSITIVE_INFINITY;
  for (const message of messages) {
    if (message.status !== 'sent') continue;
    if (message.seq === targetSeq) return { kind: 'present' };
    oldest = Math.min(oldest, message.seq);
  }
  if (nextBeforeSeq === null) return { kind: 'unreachable' };
  if (targetSeq > oldest) return { kind: 'unreachable' };
  return { kind: 'fetch', beforeSeq: nextBeforeSeq };
}

// --- dates -------------------------------------------------------------------

/** `19/11/2026 14:30`: full numeric date plus the thread's 24 h clock (`shortTime`). */
export function browseDateTime(iso: string, locale: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const day = String(at.getDate()).padStart(2, '0');
  const month = String(at.getMonth() + 1).padStart(2, '0');
  return `${day}/${month}/${at.getFullYear()} ${shortTime(iso, locale)}`;
}

/**
 * `26/09` this year, `26/09/2024` before it — the same numeric form the
 * thread's day chip uses, in both languages (see `dayLabel` in
 * `ConversationPage`: an `Intl` short date swaps day and month between
 * `en-US` and `vi-VN`).
 */
export function browseDate(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const day = String(at.getDate()).padStart(2, '0');
  const month = String(at.getMonth() + 1).padStart(2, '0');
  return at.getFullYear() === now.getFullYear() ? `${day}/${month}` : `${day}/${month}/${at.getFullYear()}`;
}
