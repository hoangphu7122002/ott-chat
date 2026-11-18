import { ok, type AppError, type RateLimiter, type RateRules, type Result } from '@ott/kernel';

/**
 * chat's per-user rate rules (E06, FR-11.1, D-148). The names are what a use case
 * asks for; the numbers are **defaults** for `make dev` and tests. A deployed
 * function gets its numbers from `RATE_LIMITS`, which Terraform builds from
 * `terraform/config/limits`, so changing a limit is a config change.
 *
 * Generous on purpose: a human sends well under 1 message a second, and the
 * limit is 5. It is a brake on scripts and floods, not on a fast typist, a paste
 * of several messages, or the QA suite's 130-message fixtures.
 */
export const ChatRate = {
  send: 'chat.send',
  react: 'chat.react',
  createGroup: 'chat.createGroup',
  search: 'chat.search',
  /** WebSocket frames per connection (typing, heartbeat); counted in-process, not in Postgres. */
  wsFrame: 'chat.wsFrame',
} as const;

export type ChatRateRule = (typeof ChatRate)[keyof typeof ChatRate];

export const CHAT_RATE_DEFAULTS: RateRules = {
  [ChatRate.send]: { limit: 300, windowSec: 60 },
  [ChatRate.react]: { limit: 300, windowSec: 60 },
  [ChatRate.createGroup]: { limit: 60, windowSec: 3600 },
  [ChatRate.search]: { limit: 120, windowSec: 60 },
  // The web client sends one typing frame per 3 s and one heartbeat a minute:
  // 30 in 10 s is about ten times what it ever sends.
  [ChatRate.wsFrame]: { limit: 30, windowSec: 10 },
};

/**
 * The one line every limited use case starts with. An absent limiter means "no
 * limit" (`make dev` without a counter, unit tests of unrelated rules); a
 * limiter that cannot count fails open inside `createRateLimiter`.
 */
export const takeRate = (
  limiter: RateLimiter | undefined,
  rule: ChatRateRule,
  userId: string,
): Promise<Result<void, AppError>> =>
  limiter === undefined ? Promise.resolve(ok(undefined)) : limiter.take(rule, userId);
