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
  /**
   * FR-1.2, FR-1.7, D-22, D-96: redirect target for OAuth and password-reset
   * links. Packaged builds (Tauri `tauri://localhost`, Capacitor
   * `https://localhost`) differ from the web origin, so `VITE_AUTH_REDIRECT_URL`
   * overrides `window.location.origin`; when unset, falls back to the origin of
   * an absolute `VITE_API_BASE_URL`, or finally `window.location.origin` on the
   * web.
   */
  authRedirectUrl: string | undefined;
  /**
   * FR-1.2: whether Google OAuth sign-in is enabled in Supabase Auth
   * (`VITE_GOOGLE_SIGN_IN=true`). Defaults to `false` so clicking "Continue
   * with Google" cannot navigate to Supabase's `Unsupported provider: provider
   * is not enabled` error page when `[auth.external.google]` has `enabled = false`.
   */
  googleSignInEnabled: boolean;
  /**
   * D-175, D-176: the address a shared QR or invite link names
   * (`VITE_PUBLIC_WEB_URL`, e.g. `https://chat.phufamily.com`). `undefined` when
   * unset: `publicWebOrigin` then uses the page's own address, or production
   * inside the native shell, whose origin (`https://localhost`) no other phone can open.
   */
  publicWebUrl: string | undefined;
  /**
   * FR-8.6, D-191: the Web Push (VAPID) public key, base64url (`VITE_VAPID_PUBLIC_KEY`, read from SSM
   * by `scripts/deploy-web.sh`). Public by design. `undefined` when unset: Settings then does not
   * offer Web Push, which is the state of every build made before the key pair exists.
   */
  vapidPublicKey: string | undefined;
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

function httpOriginOf(url: string): string | undefined {
  if (!/^https?:\/\//i.test(url)) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

/** Pure — takes the env source as a parameter so it is testable without import.meta.env. */
export function readConfig(env: EnvSource): AppConfig {
  const apiBaseUrl = typeof env.VITE_API_BASE_URL === 'string' ? env.VITE_API_BASE_URL : '/api/v1';
  const wsUrl =
    typeof env.VITE_WS_URL === 'string' && env.VITE_WS_URL.length > 0 ? env.VITE_WS_URL : undefined;
  const explicitRedirect =
    typeof env.VITE_AUTH_REDIRECT_URL === 'string' && env.VITE_AUTH_REDIRECT_URL.length > 0
      ? env.VITE_AUTH_REDIRECT_URL
      : undefined;
  const authRedirectUrl =
    explicitRedirect ??
    httpOriginOf(apiBaseUrl) ??
    (typeof window !== 'undefined' ? window.location.origin : undefined);
  const googleSignInEnabled = env.VITE_GOOGLE_SIGN_IN === 'true' || env.VITE_GOOGLE_SIGN_IN === true;

  const publicWebUrl =
    typeof env.VITE_PUBLIC_WEB_URL === 'string' && env.VITE_PUBLIC_WEB_URL.length > 0
      ? env.VITE_PUBLIC_WEB_URL
      : undefined;

  const vapidPublicKey =
    typeof env.VITE_VAPID_PUBLIC_KEY === 'string' && env.VITE_VAPID_PUBLIC_KEY.trim().length > 0
      ? env.VITE_VAPID_PUBLIC_KEY.trim()
      : undefined;

  return {
    apiBaseUrl,
    wsUrl,
    publicWebUrl,
    vapidPublicKey,
    authRedirectUrl,
    googleSignInEnabled,
    supabaseUrl: required(env, 'VITE_SUPABASE_URL'),
    supabaseAnonKey: required(env, 'VITE_SUPABASE_ANON_KEY'),
  };
}
