/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Absolute in the packaged desktop build; unset (defaults to `/api/v1`) on the web (D-96). */
  readonly VITE_API_BASE_URL?: string;
  /** Redirect target for OAuth and password-reset links in packaged builds (FR-1.2, FR-1.7). */
  readonly VITE_AUTH_REDIRECT_URL?: string;
  /** Set to `'true'` only when Google OAuth is enabled in Supabase Auth (FR-1.2). */
  readonly VITE_GOOGLE_SIGN_IN?: string;
  /** The address a shared QR / invite link names (D-175, D-176); unset: the page's own, or production in the native shell. */
  readonly VITE_PUBLIC_WEB_URL?: string;
  /** Stamped by `scripts/mobile/build-web.sh` into the APK's bundle; absent on the web. */
  readonly VITE_APP_VERSION?: string;
  readonly VITE_APP_BUILT_AT?: string;
  /** The Web Push (VAPID) public key, base64url; set by `scripts/deploy-web.sh` from SSM. Absent: no Web Push (D-191). */
  readonly VITE_VAPID_PUBLIC_KEY?: string;
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
