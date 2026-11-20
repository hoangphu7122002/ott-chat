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
  /** FR-3.7, D-165 — delivery acknowledgements per user, in Postgres. Debounced by the client, so only a script meets it. */
  deliver: 'chat.deliver',
  search: 'chat.search',
  /** FR-5.17, D-179 — votes and poll closes per user. */
  vote: 'chat.vote',
  /** FR-5.16, D-178 — link previews that cost a fetch (a cache hit costs nothing and is not counted). */
  linkPreview: 'chat.linkPreview',
  /** FR-2.8, FR-2.11 — pin, mute, archive and mark-unread changes per user, in Postgres. One tap each, so only a script meets it. */
  preference: 'chat.preference',
  /** WebSocket frames per connection (typing, heartbeat); counted in-process, not in Postgres. */
  wsFrame: 'chat.wsFrame',
  /** FR-14, D-153 — call signalling frames per connection. ICE candidates arrive in bursts, so wider than `wsFrame`. Counted in-process. */
  callFrame: 'chat.callFrame',
  /** FR-14, D-153 — ringing someone: `invite`s per user. In-process, with the frame guard. */
  callInvite: 'chat.callInvite',
  /** FR-14.2 — call-log writes per user, in Postgres. */
  callLog: 'chat.callLog',
  /** FR-14.3 — ICE-server (TURN credential) requests per user, in Postgres. */
  callIceServers: 'chat.callIceServers',
  /** D-176 — an owner creating, regenerating or revoking a group's invite link, per user, in Postgres. */
  inviteManage: 'chat.inviteManage',
  /** D-176 — joining by an invite link. Counts every attempt, hit or miss: it is the brake on guessing a token. */
  inviteJoin: 'chat.inviteJoin',
  /** FR-3.10, D-181 — `GET /presence/friends` per user, in Postgres. The client asks once a minute. */
  presenceFriends: 'chat.presenceFriends',
} as const;

export type ChatRateRule = (typeof ChatRate)[keyof typeof ChatRate];

export const CHAT_RATE_DEFAULTS: RateRules = {
  [ChatRate.send]: { limit: 300, windowSec: 60 },
  [ChatRate.react]: { limit: 300, windowSec: 60 },
  [ChatRate.createGroup]: { limit: 60, windowSec: 3600 },
  // A phone catching up on 50 chats sends ~50 acks at once; 1200 a minute is far beyond any person.
  [ChatRate.deliver]: { limit: 1200, windowSec: 60 },
  [ChatRate.search]: { limit: 120, windowSec: 60 },
  // Changing your mind is a few taps; a script flipping a vote is not.
  [ChatRate.vote]: { limit: 120, windowSec: 60 },
  // Each one is an outbound fetch of up to 3 s and 512 KB: a page of history with 30 new links is the most a person meets.
  [ChatRate.linkPreview]: { limit: 60, windowSec: 60 },
  [ChatRate.preference]: { limit: 120, windowSec: 60 },
  // The web client sends one typing frame per 3 s and one heartbeat a minute:
  // 30 in 10 s is about ten times what it ever sends.
  [ChatRate.wsFrame]: { limit: 30, windowSec: 10 },
  // One call is ~20-40 candidates in the first two seconds, from each side: 150 in 10 s is several calls' worth.
  [ChatRate.callFrame]: { limit: 150, windowSec: 10 },
  // Six rings a minute: a retry after "no answer" is fine, a ringing script is not.
  [ChatRate.callInvite]: { limit: 6, windowSec: 60 },
  [ChatRate.callLog]: { limit: 120, windowSec: 3600 },
  [ChatRate.callIceServers]: { limit: 120, windowSec: 3600 },
  [ChatRate.inviteManage]: { limit: 30, windowSec: 3600 },
  [ChatRate.inviteJoin]: { limit: 30, windowSec: 3600 },
  // One pull a minute plus one per screen opened and per reconnect: 120 a minute is far beyond a
  // person, and an answer is cheap (two caches), so this meets only a script.
  [ChatRate.presenceFriends]: { limit: 120, windowSec: 60 },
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
