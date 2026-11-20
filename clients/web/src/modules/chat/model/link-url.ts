import { LINK_PREVIEW_URL_MAX_CHARS } from '@chat/contract/api/link-preview';

/**
 * The URL a text message gets a preview card for (FR-5.16, D-178): the first
 * http(s) link in the body, without the punctuation a sentence puts after it.
 * `null` when there is none, or it is longer than the server accepts.
 */
const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/i;
const TRAILING = new Set(['.', ',', ';', ':', '!', '?', "'", '"', '*']);
const PAIRS: Readonly<Record<string, string>> = { ')': '(', ']': '[', '}': '{' };

const count = (text: string, char: string): number => text.split(char).length - 1;

export function extractFirstUrl(body: string): string | null {
  const match = URL_PATTERN.exec(body);
  if (match === null) return null;
  let url = match[0];
  for (;;) {
    const last = url.at(-1);
    if (last === undefined) return null;
    const opener = PAIRS[last];
    const unbalanced = opener !== undefined && count(url, last) > count(url, opener);
    if (TRAILING.has(last) || unbalanced) url = url.slice(0, -1);
    else break;
  }
  if (url.length > LINK_PREVIEW_URL_MAX_CHARS) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}
