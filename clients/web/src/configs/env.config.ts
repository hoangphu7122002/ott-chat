/**
 * D-96: the API base URL comes from configuration, never a literal in source.
 * The web build defaults to the relative `/api/v1` — same origin, no CORS.
 * The packaged desktop build has no origin of its own, so it sets
 * `VITE_API_BASE_URL` to an absolute URL at build time; a literal here would
 * make that build call itself and 404. The Capacitor Android/iOS shell (K2) is the
 * same case: its origin is `https://localhost`, so `VITE_API_BASE_URL` must be an
 * absolute URL there (axios `baseURL` takes one as is), and the socket URL is
 * derived from it when `VITE_WS_URL` is unset (`resolveWsUrl`).
 */
export interface AppConfig {
  apiBaseUrl: string;
  /**
   * `undefined` unless `VITE_WS_URL` is set (release #4). Left as the raw
   * override here rather than defaulted to a same-origin path: a relative
   * path is not enough to open a `WebSocket` (unlike axios's `baseURL`), so
   * turning this into an absolute `ws:`/`wss:` URL is `resolveWsUrl`'s job
   * (`modules/chat/services/chatSocket.ts`), against the page's real origin.
   */
  wsUrl: string | undefined;
  supabaseUrl: string;
  supabaseAnonKey: string;
}

type EnvSource = Record<string, string | boolean | undefined>;

function required(env: EnvSource, key: string): string {
  const value = env[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(
      `Missing required env var ${key}. Copy clients/web/.env.example to clients/web/.env and fill it in.`,
    );
  }
  return value;
}

/** Pure — takes the env source as a parameter so it is testable without import.meta.env. */
export function readConfig(env: EnvSource): AppConfig {
  const apiBaseUrl = typeof env.VITE_API_BASE_URL === 'string' ? env.VITE_API_BASE_URL : '/api/v1';
  const wsUrl =
    typeof env.VITE_WS_URL === 'string' && env.VITE_WS_URL.length > 0 ? env.VITE_WS_URL : undefined;

  return {
    apiBaseUrl,
    wsUrl,
    supabaseUrl: required(env, 'VITE_SUPABASE_URL'),
    supabaseAnonKey: required(env, 'VITE_SUPABASE_ANON_KEY'),
  };
}
