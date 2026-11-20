import type { Clock, RateLimiter } from '@ott/kernel';
import type { HttpHandler, IsAdmin, ServiceTokenConfig, VerifyAccessToken } from '@ott/platform/http';
import type { FriendsOnlineSource } from '@chat/application/friends-online-source.js';
import type {
  AiTextPort,
  BlockChecker,
  PresencePrivacyReader,
  FriendshipChecker,
  CommonGroupsReader,
  AvatarStorage,
  ConnectionRepository,
  ContentPolicy,
  ConversationBrowser,
  ConversationPreferenceRepository,
  ConversationRepository,
  EventPublisher,
  LinkPageFetcher,
  LinkPreviewCache,
  PollRepository,
  IceRelayProvider,
  OutboxRelayTrigger,
  MediaUrlSigner,
  MembershipRepository,
  MessageRepository,
  BannedTermStore,
  ModerationLog,
  ModerationReviewRepository,
  ReactionRepository,
  ReadStateRepository,
  SyncReader,
  TransactionRunner,
} from '@chat/application/ports.js';

/**
 * What every chat handler needs. This is the only part of this service's HTTP
 * layer that is its own — the request and response shapes, the caller, the
 * responder and the router all live in `@ott/platform/http`, identical in every
 * service.
 *
 * `poster` (release #4, T3) stayed gone as of release #5 T7: it was already
 * unused by `sendMessage` since T1 moved fan-out off the send path (FR-4.4),
 * and T7 gave `announceMessage` its new home in `services/realtime`.
 * `connections` comes back below for a different reason (release #7, T5) —
 * see there. `events` stays optional the same way it always has: no topic ARN
 * configured in `entrypoints/http/lambda.ts` means no publish, which is
 * exactly today's deployed behaviour for an environment without a bus.
 */
export interface ChatDeps {
  readonly conversations: ConversationRepository;
  readonly memberships: MembershipRepository;
  readonly messages: MessageRepository;
  /**
   * D-121 — the one transaction a group change and its system message share.
   * Required, not optional like the later-release ports: without it a group
   * admin route could change a group and not say so, which is the defect
   * this exists to close.
   */
  readonly transaction: TransactionRunner;
  readonly events?: EventPublisher;
  /**
   * D-145 — wakes the outbox relay after a committed conversation change.
   * Optional: `OUTBOX_RELAY_FUNCTION_NAME` unset (`make dev`, tests) means no
   * wake, and the relay's own schedule (or the dev server's loop) publishes.
   */
  readonly outboxRelay?: OutboxRelayTrigger;

  /**
   * Release #6. Absent everywhere until the media service exists, and the
   * handlers that need it answer 501 meanwhile — so an environment without
   * media configured behaves exactly as it does today rather than failing at
   * module load.
   */
  readonly media?: MediaUrlSigner;

  /**
   * Release #7. Same reasoning: reactions and read position are additions, and
   * an environment that has not been given them must keep working.
   */
  readonly reactions?: ReactionRepository;
  readonly readState?: ReadStateRepository;

  /** FR-5.17, D-179 — poll votes. Absent: a poll reads with no votes, and voting answers 500 on those two routes only. */
  readonly polls?: PollRepository;

  /** FR-5.16, D-178 — the SSRF-safe page fetcher and its cache. Absent answers 500 on `/link-preview` only. */
  readonly linkFetcher?: LinkPageFetcher;
  readonly linkCache?: LinkPreviewCache;

  /** FR-9.3 delta sync. Optional like the other later-release ports: absent answers 500 on `/sync` only. */
  readonly sync?: SyncReader;

  /** D-123 gallery and search. Optional the same way: absent answers 500 on those two routes only. */
  readonly browse?: ConversationBrowser;

  /** Chat extras: the caller's own pin/mute of a conversation. Absent answers 500 on that route only. */
  readonly preferences?: ConversationPreferenceRepository;

  /**
   * Set only where another service is expected to call in (D-115). Absent in
   * `make dev` and in any environment not given the secret, and absent means
   * *no caller may claim to be a service* — never "skip the check", which is
   * how an optional security control becomes no control at all.
   */
  readonly serviceToken?: ServiceTokenConfig;

  /**
   * D-116 tier 1. Absent means no synchronous check — `make dev`'s behaviour,
   * and every environment's behaviour before this existed. The asynchronous
   * consumer still catches what it always did, so absent degrades the window,
   * never the outcome.
   */
  readonly policy?: ContentPolicy;

  /**
   * Release #7, T5 — presence by pull (D-10, FR-3.4). A different concern
   * from the `connections`/`poster` pair T7 removed above: those posted a
   * message frame down an open socket (delivery); this only reads
   * `lastHeartbeat` back for `GET /presence/:userId`. Optional for the
   * same reason `media`/`reactions`/`readState` are — an environment that has
   * not been given a DynamoDB client yet must keep working without it.
   */
  readonly connections?: ConnectionRepository;

  /**
   * D-120 — blocks, read from `identity.blocks` at send time. Optional in the
   * type, but absent **fails closed**: opening or sending in a direct
   * conversation answers 500 rather than letting a blocked pair talk. Groups
   * never consult it. Every real wiring (lambda, dev-server) provides it.
   */
  readonly blocks?: BlockChecker;

  /**
   * FR-3.9, D-173 — who hides last seen / online, from chat's copy of the profile.
   * Absent fails closed: `GET /presence/:userId` for anyone but yourself answers 500.
   */
  readonly presencePrivacy?: PresencePrivacyReader;

  /**
   * FR-3.10, D-181 — what `GET /presence/friends` reads, behind its two caches (D-182). Built
   * once per container by the entrypoint so the caches survive between requests. Absent answers
   * 500 naming the route.
   */
  readonly friendsOnline?: FriendsOnlineSource;

  /**
   * D-159 — friendship, read from chat's copy of `identity.friend_requests`.
   * Same contract as `blocks`: absent fails closed, opening or sending in a
   * direct conversation answers 500. Groups never consult it.
   */
  readonly friends?: FriendshipChecker;

  /** Release #11 B3 — `GET /conversations?commonWith=`. Absent, that query answers 500; the plain list is unaffected. */
  readonly commonGroups?: CommonGroupsReader;

  /**
   * D-122, group avatars. Absent where no bucket is configured: the avatar
   * upload route and `PATCH { avatarKey }` answer 404, everything else works.
   */
  readonly avatars?: AvatarStorage;

  /** D-125 — the admin flag in `chat.users` (D-129), for `authenticateAdmin`. Required: an admin route must never run without it. */
  readonly isAdmin: IsAdmin;

  /** D-126 — the moderation log. Absent answers 500 on `/admin/moderation` only. */
  readonly moderationLog?: ModerationLog;

  /** D-152 — the moderation review trail. Absent answers 500 on `PUT /admin/moderation/:messageId/review` only. */
  readonly moderationReviews?: ModerationReviewRepository;

  /**
   * D-187 — the admin's banned terms: enforced on send, edit and forward (through the 60 s cache,
   * failing open) and edited through `/admin/moderation/terms`. Absent: no extra terms are
   * enforced and those routes answer 500.
   */
  readonly bannedTerms?: BannedTermStore;

  /** D-187 — the code floor (D-116 tier 1), listed read-only and refused as a new term. Set by the entrypoint from moderation's contract. */
  readonly builtInBannedTerms?: readonly string[];

  /** D-143 — on-demand AI generation port via services/ai. Absent answers 503 on `/ai/translate` & `/ai/summarize`. */
  readonly aiText?: AiTextPort;
  /** Injected ID generator for AI operations (FR-10.2). Optional on deps for non-AI test compatibility; absent fails closed (503) on `/ai/translate` & `/ai/summarize`. */
  readonly newId?: () => string;

  /**
   * E06, FR-11.1, D-148 — the per-user limiter behind sends, forwards, reactions,
   * group creation and message search. Optional like the later-release ports:
   * absent (unit tests of other routes) means unlimited, and a limiter whose
   * counter is down lets the action through (`createRateLimiter`'s contract).
   */
  readonly limiter?: RateLimiter;

  /**
   * FR-5.12, D-149 — how long after sending a message may be edited. Optional:
   * absent means `EDIT_WINDOW_MS` (fifteen minutes). Set from
   * `CHAT_EDIT_WINDOW_MINUTES` by `readEditWindowMs`, in the lambda and the dev
   * server alike.
   */
  readonly editWindowMs?: number;

  /**
   * FR-14.3, D-153 — TURN for calls. Absent means STUN only, which is a valid
   * answer for `GET /calls/ice-servers`, never an error.
   */
  readonly iceRelay?: IceRelayProvider;

  /**
   * D-153 — the calls kill switch (`CALLS_ENABLED`). `false` makes every `/calls/*` route answer 404.
   * Absent means on, like every optional port here: tests and `make dev` need not supply it.
   */
  readonly callsEnabled?: boolean;

  readonly clock: Clock;
  readonly verifyAccessToken: VerifyAccessToken;
}

export type ChatHandler = HttpHandler<ChatDeps>;
