import { PostToConnectionCommand } from '@aws-sdk/client-apigatewaymanagementapi';
import type { ApiGatewayManagementApiClient } from '@aws-sdk/client-apigatewaymanagementapi';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import type { ConnectionPoster } from '@realtime/application/ports.js';
import { toAppError } from './errors.js';

/**
 * Pushes one frame down one open WebSocket, through API Gateway's management
 * API — the only way a Lambda can reach a connection it is not currently
 * handling. Moved from `services/chat` (T7) — it was defined there but
 * never constructed in production; `announceMessage` was its first real
 * caller.
 *
 * **Release #7: takes the `SocketFrame` already built**, rather than
 * building `{ type: 'message', message }` itself — `announceReaction` needs
 * this same "ship bytes to a connection" behaviour for a `ReactionFrame`,
 * and the envelope is the caller's decision (which kind of thing happened),
 * never this adapter's.
 *
 * ## A gone connection is not an error
 *
 * API Gateway answers `410 GoneException` for a connection that has closed —
 * which is normal, because a client that vanished never told anyone. The
 * caller (`announceMessage`, `announceReaction`) forgets it and carries on.
 * This method still reports it as an `err` so the caller can distinguish
 * "drop this connection" from "it worked", but **nothing upstream may fail a
 * send because of it**.
 */
export const createConnectionPoster = (client: ApiGatewayManagementApiClient): ConnectionPoster => ({
  async post(connectionId: string, frame: SocketFrame): Promise<Result<void, AppError>> {
    try {
      await client.send(
        new PostToConnectionCommand({
          ConnectionId: connectionId,
          Data: new TextEncoder().encode(JSON.stringify(frame)),
        }),
      );
      return ok(undefined);
    } catch (error) {
      return err(toAppError('post', error));
    }
  },
});
