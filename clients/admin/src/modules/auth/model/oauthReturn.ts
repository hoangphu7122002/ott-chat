/**
 * When Google (through Supabase) sends the person back with a failure, the
 * reason is in the URL: `#error=access_denied&error_description=…` for the
 * implicit flow supabase-js uses here, or the same names in the query string.
 * A success carries `#access_token=…` instead, which supabase-js consumes
 * itself (`detectSessionInUrl`).
 *
 * Pure. Returns the provider's description, or `null` when this URL is no
 * failed return. The text is for the console, never for the screen: the page
 * says one fixed sentence (`signIn.oauthFailed`).
 */
export function readOAuthReturnError(search: string, hash: string): string | null {
  for (const raw of [hash, search]) {
    const params = new URLSearchParams(raw.replace(/^[#?]/, ''));
    const error = params.get('error');
    if (error !== null && error.length > 0) return params.get('error_description') ?? error;
  }
  return null;
}

/** The URL without the failed return's parameters, so a reload does not show the failure again. */
export function stripOAuthReturn(href: string): string {
  const url = new URL(href);
  url.hash = '';
  for (const name of ['error', 'error_code', 'error_description']) url.searchParams.delete(name);
  return `${url.pathname}${url.search}`;
}
