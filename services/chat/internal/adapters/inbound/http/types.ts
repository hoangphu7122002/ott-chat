import type { Clock } from '@ott/kernel';
import type { HttpHandler, VerifyAccessToken } from '@ott/platform/http';
import type {
  ConnectionPoster,
  ConnectionRepository,
  ConversationRepository,
  EventPublisher,
  MembershipRepository,
  MessageRepository,
} from '@chat/application/ports.js';

/**
 * What every chat handler needs. This is the only part of this service's HTTP
 * layer that is its own — the request and response shapes, the caller, the
 * responder and the router all live in `@ott/platform/http`, identical in every
 * service.
 *
 * `connections`/`poster` are **optional** (release #4, T3) and, as of release
 * #5 T1, unused by `sendMessage` — fan-out moved off the send path (FR-4.4);
 * they stay here only because removing them cascades into files outside T1's
 * scope (see the PR). `events` is optional the same way `connections`/`poster`
 * were: no topic ARN configured in `entrypoints/http/lambda.ts` means no
 * publish, which is exactly today's deployed behaviour for an environment
 * without a bus.
 */
export interface ChatDeps {
  readonly conversations: ConversationRepository;
  readonly memberships: MembershipRepository;
  readonly messages: MessageRepository;
  readonly connections?: ConnectionRepository;
  readonly poster?: ConnectionPoster;
  readonly events?: EventPublisher;
  readonly clock: Clock;
  readonly verifyAccessToken: VerifyAccessToken;
}

export type ChatHandler = HttpHandler<ChatDeps>;
