import { PostToConnectionCommand } from '@aws-sdk/client-apigatewaymanagementapi';
import type { ApiGatewayManagementApiClient } from '@aws-sdk/client-apigatewaymanagementapi';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import type { ConnectionPoster } from '@chat/application/ports.js';
import { toAppError } from './errors.js';

/**
 * Pushes one frame down one open WebSocket, through API Gateway's management
 * API — the only way a Lambda reaches a connection it is not itself handling.
 *
 * `services/realtime` has a copy of this, and that is deliberate rather than
 * duplication to be cleaned up: the two services reach the same API for
 * different reasons and must be able to diverge. Realtime posts messages it
 * read off the bus; this posts a typing frame that **may never touch the bus**
 * (D-11), which is the whole reason chat-ws needs its own.
 *
 * A closed connection answers `410 GoneException`, which is normal — a client
 * that vanished told nobody. Reported as `err` so a caller could distinguish
 * "drop this connection" from "it worked", but no caller may fail a relay
 * over it.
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
