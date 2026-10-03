/**
 * Which language the app is in, and how that choice is made and kept (T22).
 *
 * Everything here is pure except the two `localStorage` wrappers at the bottom,
 * which are the only part that cannot be unit-tested without a browser. That
 * split is deliberate: `resolveInitialLocale` is the rule, and a rule with a
 * `window` reference in it can only be checked by opening a browser.
 */

/** Vietnamese first: it is the default, and this order is the order the switch draws. */
export const LOCALES = ['vi', 'en'] as const;

export type Locale = (typeof LOCALES)[number];

/**
 * **Vietnamese, not English.** This app is coursework for a Vietnamese class and
 * the brief names Zalo; an English default would be the wrong guess for most of
 * the people who open it. `navigator.language` still wins when it says anything
 * we have a catalogue for — this is the answer when it does not.
 */
export const DEFAULT_LOCALE: Locale = 'vi';

/** `localStorage` key. Namespaced like `ott.auth.token` (D-97), for the same reason. */
export const LOCALE_STORAGE_KEY = 'ott.locale';

/**
 * What goes in `<html lang>`. Not decoration: a screen reader picks its
 * pronunciation from it, and `--leading-vn` exists because Vietnamese
 * diacritics clip at tighter line heights.
 */
export const HTML_LANG: Readonly<Record<Locale, string>> = { vi: 'vi', en: 'en' };

/**
 * What goes to `Intl`. A full BCP-47 tag, because the region is what decides
 * the group separator — `Intl.NumberFormat('vi-VN')` gives `128.473` where
 * `en-US` gives `128,473`, and a bare `en` is not guaranteed to resolve the
 * same way in every engine.
 */
export const INTL_LOCALE: Readonly<Record<Locale, string>> = { vi: 'vi-VN', en: 'en-US' };

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/**
 * `en-GB` → `en`, `vi-VN` → `vi`, `fr` → `null`.
 *
 * Only the primary subtag is read. A tag we have no catalogue for answers
 * `null` rather than a guess, so the caller can fall through to the next
 * preference and then to `DEFAULT_LOCALE`.
 */
export function localeFromLanguageTag(tag: string | null | undefined): Locale | null {
  if (typeof tag !== 'string') return null;
  const primary = tag.trim().toLowerCase().split('-')[0];
  return isLocale(primary) ? primary : null;
}

/**
 * The whole rule, in order:
 *
 * 1. what the person last chose, if anything — a stored choice is an explicit
 *    one and outranks every signal the browser can offer;
 * 2. the browser's language preferences, most-preferred first, first one we
 *    have a catalogue for;
 * 3. `DEFAULT_LOCALE` — Vietnamese.
 */
export function resolveInitialLocale(
  stored: string | null | undefined,
  languages: readonly string[] = [],
): Locale {
  if (isLocale(stored)) return stored;
  for (const tag of languages) {
    const match = localeFromLanguageTag(tag);
    if (match !== null) return match;
  }
  return DEFAULT_LOCALE;
}

/**
 * `navigator.languages` with `navigator.language` as the fallback, as an array
 * this module's pure half can take. Separate from `resolveInitialLocale` so
 * that function never touches a global.
 */
export function browserLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return [];
  const list = navigator.languages;
  if (Array.isArray(list) && list.length > 0) return list;
  return typeof navigator.language === 'string' ? [navigator.language] : [];
}

/** Both wrappers swallow: Safari in private mode throws on `localStorage` access. */
export function readStoredLocale(): Locale | null {
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    return isLocale(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function storeLocale(locale: Locale): void {
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // A choice that cannot be persisted still applies to this session.
  }
}
