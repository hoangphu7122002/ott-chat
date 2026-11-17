/**
 * Pure helpers for state kept in the query string. The admin app has no router
 * (four sections held in state), so the URL carries exactly what a person would
 * want to bookmark or send: the section, the sort, the filters.
 */

/** `patch` applied to `search`: a `null`/empty/`undefined` value removes the key. Returns `''` or `'?a=b'`. */
export function patchSearch(
  search: string,
  patch: Readonly<Record<string, string | null | undefined>>,
): string {
  const params = new URLSearchParams(search);
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === undefined || value === '') params.delete(key);
    else params.set(key, value);
  }
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}

/** The value of `key` if it is one of `allowed`, else `fallback`: a bookmarked `?view=` that no longer exists lands on the default. */
export function readChoice<T extends string>(
  search: string,
  key: string,
  allowed: readonly T[],
  fallback: T,
): T {
  const value = new URLSearchParams(search).get(key);
  return allowed.find((candidate) => candidate === value) ?? fallback;
}
