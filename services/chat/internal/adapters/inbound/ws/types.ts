import type { Clock, RateLimiter } from '@ott/kernel';
import type { VerifyAccessToken } from '@ott/platform/http';
import type {
  BlockChecker,
  CallAnswerClaims,
  CallRouteCache,
  ConnectionPoster,
  ConnectionRepository,
  ConversationRepository,
  EventPublisher,
  MembershipRepository,
} from '@chat/application/ports.js';

/**
 * What every chat WebSocket route needs. The socket's counterpart to
 * `adapters/inbound/http/types.ts` — no `ConversationRepository` or
 * `MessageRepository` here, because `$connect`/`$disconnect`/`$default`
 * never touch a message; that stays `POST /messages`'s job alone.
 */
export interface ChatWsDeps {
  readonly connections: ConnectionRepository;

  /**
   * Release #7, T6 — typing (FR-3.5, D-11). Both optional: an environment not
   * given them relays nothing and every other route behaves exactly as before,
   * the same partial-deploy rule `ChatDeps.media`/`reactions`/`readState`
   * follow. Absent means "no typing here", never "skip the checks".
   *
   * `memberships` is how the socket learns who to relay to and how large the
   * group is; `poster` is how it reaches them. chat had a poster in release #4
   * and lost it in R5 T7 when message fan-out moved to `services/realtime` —
   * it is back for typing alone, because D-11 forbids typing the bus and the
   * bus is the only way into realtime.
   */
  readonly memberships?: MembershipRepository;
  readonly poster?: ConnectionPoster;
  /**
   * E06, D-148 — a per-connection frame guard (`ChatRate.wsFrame`, keyed by
   * connection id) over an in-process counter. Optional: absent means every
   * frame is processed, as before.
   */
  readonly frameGuard?: RateLimiter;
  /**
   * FR-14, D-153 — what relaying a call signal needs beyond typing's `memberships`
   * and `poster`: the conversation (to find the other person of the pair) and
   * `blocks`. Absent `conversations` means no call relay here — `call` frames are
   * dropped like any frame this environment does not serve; absent `blocks` fails
   * an `invite` closed.
   */
  readonly conversations?: ConversationRepository;
  readonly blocks?: BlockChecker;
  readonly callRoutes?: CallRouteCache;
  /** BUG-008 — first answer wins across containers. Absent means every answer is relayed. */
  readonly callAnswers?: CallAnswerClaims;
  /**
   * D-153 — the calls kill switch (`CALLS_ENABLED`). `false` makes the socket drop every `call` frame
   * before any read, silently: a client gets no answer, which is what its status probe has already told
   * it (the HTTP routes are 404). Absent means on.
   */
  readonly callsEnabled?: boolean;
  readonly clock: Clock;
  readonly verifyAccessToken: VerifyAccessToken;
  /**
   * FR-3.10, D-181 — the event bus, for `PresenceChanged` on a person's first connection and last
   * disconnection. Optional at this seam like `ChatDeps.events`: where there is no bus (`make dev`,
   * an environment deployed before this) nothing is announced and `$connect`/`$disconnect` behave
   * exactly as before. Best-effort: a failed publish never fails the socket event.
   */
  readonly events?: EventPublisher;
}

/** A route's answer to API Gateway. WebSocket has no body, only a status. */
export interface WsResponse {
  readonly status: number;
}
