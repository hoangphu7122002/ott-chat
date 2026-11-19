import type { FeatureFlags } from '@web/configs/feature-flags.config';

/**
 * Lambda cold starts are the slowest thing a first-time visitor meets: each of
 * the four functions (identity, chat, analytics, ai) boots on its own first
 * request. The web app knows it is about to need them — it just loaded — so on
 * start, signed in or not, it sends one throwaway request to each, and the
 * containers are warm by the time the first real call arrives.
 *
 * Each target is a GET that every handler answers 401 to *before* touching the
 * database: the route is matched, the origin header checked, then `authenticate`
 * rejects the missing bearer token (`platform/src/http/authenticate.ts`; the
 * first line of each handler). Nothing is read, no connection is opened, and no
 * token is ever sent. If one of these routes ever stops authenticating first, it
 * must be replaced here — never kept.
 *
 *  - identity  `GET /me`
 *  - chat      `GET /sync`        (`withCaller` → `authenticate`, before the query is parsed)
 *  - analytics `GET /analytics/me`
 *  - ai        `GET /ai/status`
 *
 * CloudFront serves `/api/v1/*` with the CachingDisabled policy, so the 401 is
 * never cached and cannot be handed to a signed-in user.
 */
export interface PrewarmTarget {
  readonly service: 'identity' | 'chat' | 'analytics' | 'ai';
  /** Relative to the API base URL. */
  readonly path: string;
}

export const PREWARM_TARGETS: readonly PrewarmTarget[] = [
  { service: 'identity', path: '/me' },
  { service: 'chat', path: '/sync' },
  { service: 'analytics', path: '/analytics/me' },
  { service: 'ai', path: '/ai/status' },
];

/** At most one round per this long, across reloads of the same tab. */
export const PREWARM_INTERVAL_MS = 4 * 60 * 1000;
export const PREWARM_TIMEOUT_MS = 3000;
export const PREWARM_KEY = 'ott.prewarmAt';

export interface PrewarmStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Whether a round is due. No record, an unreadable one, or one from the future
 * (clock change) means due; storage that throws means a fresh round per page
 * load, which is the floor the once-per-load flag in `startPrewarm` enforces.
 */
export function isPrewarmDue(storage: PrewarmStorage | null, now: number): boolean {
  if (storage === null) return true;
  try {
    const last = Number(storage.getItem(PREWARM_KEY));
    if (!Number.isFinite(last) || last <= 0 || last > now) return true;
    return now - last >= PREWARM_INTERVAL_MS;
  } catch {
    return true;
  }
}

function markPrewarmed(storage: PrewarmStorage | null, now: number): void {
  try {
    storage?.setItem(PREWARM_KEY, String(now));
  } catch {
    // Throttling is best effort; the once-per-load flag still holds.
  }
}

/** `https://x.test/api/v1/` + `/me` → `https://x.test/api/v1/me`. */
export function prewarmUrl(apiBaseUrl: string, path: string): string {
  return `${apiBaseUrl.replace(/\/+$/, '')}${path}`;
}

export interface PrewarmDeps {
  readonly apiBaseUrl: string;
  readonly flags: FeatureFlags;
  readonly storage: PrewarmStorage | null;
  readonly now: number;
  readonly fetchFn: typeof fetch;
}

const MOCKED: Record<PrewarmTarget['service'], keyof FeatureFlags> = {
  identity: 'USE_MOCK_IDENTITY',
  chat: 'USE_MOCK_CHAT',
  analytics: 'USE_MOCK_ANALYTICS',
  ai: 'USE_MOCK_AI',
};

/**
 * One round if it is due. Returns the URLs it fired (empty when throttled or
 * every service is mocked) so a test can assert on them. Fire and forget: the
 * promises are not returned, a failure is swallowed, nothing is logged.
 */
export function prewarmBackend(deps: PrewarmDeps): string[] {
  const targets = PREWARM_TARGETS.filter((target) => !deps.flags[MOCKED[target.service]]);
  if (targets.length === 0 || !isPrewarmDue(deps.storage, deps.now)) return [];

  markPrewarmed(deps.storage, deps.now);
  const urls = targets.map((target) => prewarmUrl(deps.apiBaseUrl, target.path));
  for (const url of urls) {
    try {
      deps
        .fetchFn(url, {
          method: 'GET',
          cache: 'no-store',
          keepalive: false,
          // No cookies, and no Authorization header: this request is anonymous.
          credentials: 'omit',
          ...(typeof AbortSignal.timeout === 'function'
            ? { signal: AbortSignal.timeout(PREWARM_TIMEOUT_MS) }
            : {}),
        })
        .catch(() => undefined);
    } catch {
      // A synchronous throw (malformed URL, blocked fetch) is as harmless as a rejection.
    }
  }
  return urls;
}

let started = false;

/**
 * Entry point, called once from `main.tsx` after the first render. Production
 * builds only: `vite dev` and vitest (`MODE === 'test'`) never warm anything,
 * and a service whose `USE_MOCK_*` flag is on has no Lambda to wake.
 */
export function startPrewarm(deps: Omit<PrewarmDeps, 'now' | 'fetchFn'> & { enabled: boolean }): void {
  if (started || !deps.enabled) return;
  started = true;
  const run = () => {
    prewarmBackend({ ...deps, now: Date.now(), fetchFn: (input, init) => fetch(input, init) });
  };
  // After first paint: idle time where the browser has it, the next task where it does not (Safari).
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 0);
}

/** Test seam: forgets that this page load already started a round. */
export function resetPrewarmForTest(): void {
  started = false;
}
