/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_AUTH_REDIRECT_URL?: string;
  readonly VITE_GOOGLE_SIGN_IN?: string;
  readonly VITE_USE_MOCK_IDENTITY?: string;
  readonly VITE_USE_MOCK_ANALYTICS?: string;
  readonly VITE_USE_MOCK_ADMIN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
