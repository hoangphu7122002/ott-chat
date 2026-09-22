/**
 * D-96: the API base URL comes from configuration, never a literal in source.
 * The web build defaults to the relative `/api/v1` — same origin, no CORS.
 * The packaged desktop build has no origin of its own, so it sets
 * `VITE_API_BASE_URL` to an absolute URL at build time; a literal here would
 * make that build call itself and 404.
 */
export interface AppConfig {
  apiBaseUrl: string;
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

  return {
    apiBaseUrl,
    supabaseUrl: required(env, 'VITE_SUPABASE_URL'),
    supabaseAnonKey: required(env, 'VITE_SUPABASE_ANON_KEY'),
  };
}
