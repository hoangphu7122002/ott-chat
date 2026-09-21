/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Absolute in the packaged desktop build; unset (defaults to `/api/v1`) on the web (D-96). */
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
