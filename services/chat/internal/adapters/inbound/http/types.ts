import type { Clock } from '@ott/kernel';
import type { HttpHandler, ServiceTokenConfig, VerifyAccessToken } from '@ott/platform/http';
import type {
  ConnectionRepository,
  ContentPolicy,
  ConversationRepository,
  EventPublisher,
  MediaUrlSigner,
  MembershipRepository,
  MessageRepository,
  ReactionRepository,
  ReadStateRepository,
  SyncReader,
  UnreadCounter,
  UserDirectory,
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

  /** FR-9.3 delta sync. Optional like the other later-release ports: absent answers 500 on `/sync` only. */
  readonly sync?: SyncReader;

  /** FR-8.1 unread badge. Absent, every conversation lists with `unreadCount: 0`. */
  readonly unread?: UnreadCounter;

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
   * Who a member is, by name (FR-1.3), read from `identity.profiles` at read
   * time. Optional like the other read-side additions: absent, members are
   * listed without names rather than not at all.
   */
  readonly directory?: UserDirectory;

  readonly clock: Clock;
  readonly verifyAccessToken: VerifyAccessToken;
}

export type ChatHandler = HttpHandler<ChatDeps>;
