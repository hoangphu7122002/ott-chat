import type { Clock } from '@ott/kernel';
import type { HttpHandler, ServiceTokenConfig, VerifyAccessToken } from '@ott/platform/http';
import type {
  ContentPolicy,
  ConversationRepository,
  EventPublisher,
  MediaUrlSigner,
  MembershipRepository,
  MessageRepository,
  ReactionRepository,
  ReadStateRepository,
} from '@chat/application/ports.js';

/**
 * What every chat handler needs. This is the only part of this service's HTTP
 * layer that is its own — the request and response shapes, the caller, the
 * responder and the router all live in `@ott/platform/http`, identical in every
 * service.
 *
 * `connections`/`poster` (release #4, T3) are gone as of release #5 T7: they
 * were already unused by `sendMessage` since T1 moved fan-out off the send
 * path (FR-4.4), and T7 gave `announceMessage` its new home in
 * `services/realtime` — nothing left in `services/chat` to carry them for.
 * `events` stays optional the same way they were: no topic ARN configured in
 * `entrypoints/http/lambda.ts` means no publish, which is exactly today's
 * deployed behaviour for an environment without a bus.
 */
export interface ChatDeps {
  readonly conversations: ConversationRepository;
  readonly memberships: MembershipRepository;
  readonly messages: MessageRepository;
  readonly events?: EventPublisher;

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

  readonly clock: Clock;
  readonly verifyAccessToken: VerifyAccessToken;
}

export type ChatHandler = HttpHandler<ChatDeps>;
