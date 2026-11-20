import { err, ok, type Result } from './result.js';
import { rateLimited, type AppError } from './errors.js';
import type { Clock } from './clock.js';

/**
 * Per-subject rate limiting (E06, FR-11.1, D-148): at most `limit` actions in
 * each `windowSec`-second window. Pure — the clock and the counter are ports —
 * so the rule is testable with a fake of each and the same code serves a use
 * case (Postgres counter) and a WebSocket frame guard (in-process counter).
 *
 * **Fixed window**, aligned to the epoch: one counter row per `(subject, window)`
 * and one atomic increment per check. Its known weakness is a burst of up to
 * 2 x `limit` straddling a window edge; that is accepted because the limits here
 * are a spam brake with generous values, not a contract (D-148).
 */
export interface RateRule {
  /** Actions allowed per window. `0` (or a window of `0`) switches the rule off — it then allows everything. */
  readonly limit: number;
  readonly windowSec: number;
}

/** Rule name (e.g. `chat.send`) → numbers. The name is part of the counter key. */
export type RateRules = Readonly<Record<string, RateRule>>;

/** What a use case needs. It names a rule; the numbers are configuration. */
export interface RateLimiter {
  /**
   * Counts one action by `subject` (a user id) under the rule called `ruleName`.
   *
   * `ok` → allowed. `err(RATE_LIMITED)` → refused, with `detail.retryAfterSec`
   * (>= 1) so the boundary can answer 429 + `Retry-After` and a client can wait
   * exactly as long as it must. Never throws.
   *
   * **Fails open**: if the counter is unreachable the action is allowed. A
   * limiter that takes chat down when its own store is down trades an abuse
   * control for an outage, and the edge throttle (API Gateway) still stands.
   * An unknown `ruleName` is also allowed — a rule absent from configuration
   * means "no limit", never "block everything".
   */
  take(ruleName: string, subject: string): Promise<Result<void, AppError>>;
}

/**
 * The storage the limiter counts in. One call, atomic: add one to the counter
 * for `(key, windowStartMs)` and return the new value. `expiresAtMs` is when the
 * row may be deleted (the window's end plus slack) — the store owns pruning.
 */
export interface RateCounter {
  increment(key: string, windowStartMs: number, expiresAtMs: number): Promise<Result<number, AppError>>;
}

export interface RateLimiterDeps {
  readonly counter: RateCounter;
  readonly clock: Clock;
  readonly rules: RateRules;
  /** Called when the counter failed and the action was let through. For logging; must not throw. */
  readonly onStoreError?: (error: AppError, ruleName: string) => void;
}

/** How long past its window a counter row is kept, so a slow clock cannot see it vanish. */
const EXPIRY_SLACK_SEC = 60;

export const createRateLimiter = (deps: RateLimiterDeps): RateLimiter => ({
  async take(ruleName, subject) {
    const rule = deps.rules[ruleName];
    if (rule === undefined || rule.limit <= 0 || rule.windowSec <= 0) return ok(undefined);

    const windowMs = rule.windowSec * 1000;
    const nowMs = deps.clock.now().getTime();
    const windowStartMs = Math.floor(nowMs / windowMs) * windowMs;
    const windowEndMs = windowStartMs + windowMs;

    const counted = await deps.counter.increment(
      `${ruleName}:${subject}`,
      windowStartMs,
      windowEndMs + EXPIRY_SLACK_SEC * 1000,
    );
    if (!counted.ok) {
      try {
        deps.onStoreError?.(counted.error, ruleName);
      } catch {
        // a broken logger must not turn an allowed action into a failure
      }
      return ok(undefined);
    }
    if (counted.value <= rule.limit) return ok(undefined);

    const retryAfterSec = Math.max(1, Math.ceil((windowEndMs - nowMs) / 1000));
    return err(rateLimited(`too many requests (${ruleName}); try again in ${retryAfterSec}s`, retryAfterSec));
  },
});

/** No limits. For tests, and for an environment that has not been given a counter. */
export const unlimited: RateLimiter = { take: () => Promise.resolve(ok(undefined)) };

/**
 * A counter that lives in this process. Cheap and wrong across containers — which
 * is acceptable where the cost of a miss is small (a WebSocket frame guard) and
 * the alternative is a network call per frame. Expired rows are dropped as the
 * map grows, so memory is bounded by the subjects active in one window.
 */
export const createMemoryRateCounter = (): RateCounter => {
  const rows = new Map<string, { windowStartMs: number; count: number; expiresAtMs: number }>();
  return {
    increment(key, windowStartMs, expiresAtMs) {
      const row = rows.get(key);
      if (row === undefined || row.windowStartMs !== windowStartMs) {
        if (rows.size >= 10_000) {
          for (const [k, v] of rows) if (v.expiresAtMs <= windowStartMs) rows.delete(k);
        }
        rows.set(key, { windowStartMs, count: 1, expiresAtMs });
        return Promise.resolve(ok(1));
      }
      row.count += 1;
      return Promise.resolve(ok(row.count));
    },
  };
};

/**
 * Rules = the owning service's defaults, overridden by `RATE_LIMITS` (a JSON
 * object `{ "<name>": { "limit": n, "windowSec": s } }`) which Terraform sets from
 * `terraform/config/limits`. A malformed override is ignored, field by field, and
 * the default stands — a typo in an environment variable must not remove a limit
 * or crash a cold start.
 */
export const resolveRateRules = (defaults: RateRules, raw: string | undefined): RateRules => {
  if (raw === undefined || raw.trim() === '') return defaults;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return defaults;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return defaults;
  const overrides = parsed as Record<string, unknown>;
  const merged: Record<string, RateRule> = { ...defaults };
  for (const [name, base] of Object.entries(defaults)) {
    const override = overrides[name];
    if (typeof override !== 'object' || override === null) continue;
    // Two spellings: `{ limit, windowSec }` and the compact `[limit, windowSec]` that Terraform
    // emits, because the Lambda environment is capped at 4 KB and ott-chat-dev outgrew it
    // with the object form. A function built before the array form read it as "no override"
    // and kept its compiled default, which Terraform keeps equal to the configured number.
    const { limit, windowSec } = Array.isArray(override)
      ? { limit: override[0] as unknown, windowSec: override[1] as unknown }
      : (override as { limit?: unknown; windowSec?: unknown });
    merged[name] = {
      limit: typeof limit === 'number' && Number.isInteger(limit) && limit >= 0 ? limit : base.limit,
      windowSec:
        typeof windowSec === 'number' && Number.isInteger(windowSec) && windowSec > 0
          ? windowSec
          : base.windowSec,
    };
  }
  return merged;
};
