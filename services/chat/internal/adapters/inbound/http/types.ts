import type { Clock } from '@ott/kernel';
import type { HttpHandler, VerifyAccessToken } from '@ott/platform/http';
import type {
  ConnectionPoster,
  ConnectionRepository,
  ConversationRepository,
  MembershipRepository,
  MessageRepository,
} from '@chat/application/ports.js';

/**
 * What every chat handler needs. This is the only part of this service's HTTP
 * layer that is its own — the request and response shapes, the caller, the
 * responder and the router all live in `@ott/platform/http`, identical in every
 * service.
 *
 * `connections`/`poster` are **optional** (release #4, T3): the real
 * `ConnectionRepository`/`ConnectionPoster` adapters are other tickets' work, not
 * yet wired into `entrypoints/http/lambda.ts`. `sendMessage` degrades to "no
 * realtime fan-out" when either is absent, which is exactly today's deployed
 * behaviour.
 */
export interface ChatDeps {
  readonly conversations: ConversationRepository;
  readonly memberships: MembershipRepository;
  readonly messages: MessageRepository;
  readonly connections?: ConnectionRepository;
  readonly poster?: ConnectionPoster;
  readonly clock: Clock;
  readonly verifyAccessToken: VerifyAccessToken;
}

export type ChatHandler = HttpHandler<ChatDeps>;
