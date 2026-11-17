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

/** A search string holding only `keep`: what switching section does to the filters of the one before it. */
export function onlyKeys(search: string, keep: readonly string[]): string {
  const from = new URLSearchParams(search);
  const to = new URLSearchParams();
  for (const key of keep) {
    const value = from.get(key);
    if (value !== null) to.set(key, value);
  }
  const text = to.toString();
  return text === '' ? '' : `?${text}`;
}
