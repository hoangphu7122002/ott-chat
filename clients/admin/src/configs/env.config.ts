/**
 * Environment, read once. Pure functions over an env source so they are testable
 * without `import.meta.env`. Same env names as clients/web.
 */
export interface AppConfig {
  /** Relative by default (`/api/v1`): same origin in production (CloudFront) and in dev (Vite proxy). */
  readonly apiBaseUrl: string;
  readonly supabaseUrl: string | undefined;
  readonly supabaseAnonKey: string | undefined;
  /**
   * Where Google sends the person back (FR-1.2): `VITE_AUTH_REDIRECT_URL`, else
   * this page's own origin. The origin must be in Supabase Auth's redirect URL
   * allow-list (docs/ops/auth-providers.md); the admin app has its own.
   */
  readonly authRedirectUrl: string | undefined;
  /**
   * Whether Google is enabled in Supabase Auth (`VITE_GOOGLE_SIGN_IN=true`), as in
   * clients/web: off by default, so the button never leads to Supabase's
   * "provider is not enabled" page.
   */
  readonly googleSignInEnabled: boolean;
}

export interface FeatureFlags {
  readonly USE_MOCK_IDENTITY: boolean;
  readonly USE_MOCK_ANALYTICS: boolean;
  /** Accounts and the moderation log (D-126). */
  readonly USE_MOCK_ADMIN: boolean;
}

type EnvSource = Readonly<Record<string, unknown>>;

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

const asFlag = (value: unknown): boolean => value === 'true' || value === true;

export function readConfig(env: EnvSource): AppConfig {
  return {
    apiBaseUrl: asString(env['VITE_API_BASE_URL']) ?? '/api/v1',
    supabaseUrl: asString(env['VITE_SUPABASE_URL']),
    supabaseAnonKey: asString(env['VITE_SUPABASE_ANON_KEY']),
    authRedirectUrl:
      asString(env['VITE_AUTH_REDIRECT_URL']) ??
      (typeof window === 'undefined' ? undefined : window.location.origin),
    googleSignInEnabled: asFlag(env['VITE_GOOGLE_SIGN_IN']),
  };
}

export function readFeatureFlags(env: EnvSource): FeatureFlags {
  return {
    USE_MOCK_IDENTITY: asFlag(env['VITE_USE_MOCK_IDENTITY']),
    USE_MOCK_ANALYTICS: asFlag(env['VITE_USE_MOCK_ANALYTICS']),
    USE_MOCK_ADMIN: asFlag(env['VITE_USE_MOCK_ADMIN']),
  };
}

/** The Supabase pair, or a thrown error naming what is missing. Only the real sign-in needs it. */
export function requireSupabase(config: AppConfig): { url: string; anonKey: string } {
  if (config.supabaseUrl === undefined || config.supabaseAnonKey === undefined) {
    throw new Error(
      'Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY. Copy clients/admin/.env.example to clients/admin/.env.local, or set VITE_USE_MOCK_IDENTITY=true.',
    );
  }
  return { url: config.supabaseUrl, anonKey: config.supabaseAnonKey };
}

let config: AppConfig | undefined;
let flags: FeatureFlags | undefined;

export function getConfig(): AppConfig {
  config ??= readConfig(import.meta.env);
  return config;
}

export function getFeatureFlags(): FeatureFlags {
  flags ??= readFeatureFlags(import.meta.env);
  return flags;
}

/** Picks the mock or the real implementation by flag. Both satisfy the same contract-typed `T`. */
export function chooseService<T>(useMock: boolean, impl: { mock: () => T; real: () => T }): T {
  return useMock ? impl.mock() : impl.real();
}
