import type { Clock } from '@ott/kernel';
import type { VerifyAccessToken } from '@ott/platform/http';
import type { ConnectionRepository } from '@chat/application/ports.js';

/**
 * What every chat WebSocket route needs. The socket's counterpart to
 * `adapters/inbound/http/types.ts` — no `ConversationRepository` or
 * `MessageRepository` here, because `$connect`/`$disconnect`/`$default`
 * never touch a message; that stays `POST /messages`'s job alone.
 */
export interface ChatWsDeps {
  readonly connections: ConnectionRepository;
  readonly clock: Clock;
  readonly verifyAccessToken: VerifyAccessToken;
}

/** A route's answer to API Gateway. WebSocket has no body, only a status. */
export interface WsResponse {
  readonly status: number;
}
