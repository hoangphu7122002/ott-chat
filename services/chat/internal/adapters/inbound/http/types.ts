import type { Clock } from '@ott/kernel';
import type { HttpHandler, VerifyAccessToken } from '@ott/platform/http';
import type {
  ConversationRepository,
  MembershipRepository,
  MessageRepository,
} from '@chat/application/ports.js';

/**
 * What every chat handler needs. This is the only part of this service's HTTP
 * layer that is its own — the request and response shapes, the caller, the
 * responder and the router all live in `@ott/platform/http`, identical in every
 * service.
 */
export interface ChatDeps {
  readonly conversations: ConversationRepository;
  readonly memberships: MembershipRepository;
  readonly messages: MessageRepository;
  readonly clock: Clock;
  readonly verifyAccessToken: VerifyAccessToken;
}

export type ChatHandler = HttpHandler<ChatDeps>;
