import { PostToConnectionCommand } from '@aws-sdk/client-apigatewaymanagementapi';
import type { ApiGatewayManagementApiClient } from '@aws-sdk/client-apigatewaymanagementapi';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import type { ConnectionPoster } from '@chat/application/ports.js';
import type { Message } from '@chat/domain/message.js';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import { toMessageDto } from '@chat/adapters/translate/message-dto.js';
import { toAppError } from './errors.js';

/**
 * Pushes one frame down one open WebSocket, through API Gateway's management
 * API — the only way a Lambda can reach a connection it is not currently
 * handling.
 *
 * The frame carries `MessageDto`, the **same shape the HTTP route returns**
 * (T0's contract). That is deliberate: a client with one message shape has one
 * code path, and `merge()` on the client takes a socket frame and an HTTP
 * response without caring which it got.
 *
 * ## A gone connection is not an error
 *
 * API Gateway answers `410 GoneException` for a connection that has closed —
 * which is normal, because a client that vanished never told anyone. The caller
 * (`announceMessage`) forgets it and carries on. This method still reports it as
 * an `err` so the caller can distinguish "drop this connection" from "it
 * worked", but **nothing upstream may fail a send because of it** — the message
 * is already committed, and failing the write because a socket died would make
 * delivery worse rather than better.
 */
export const createConnectionPoster = (client: ApiGatewayManagementApiClient): ConnectionPoster => ({
  async post(connectionId: string, message: Message): Promise<Result<void, AppError>> {
    const frame: SocketFrame = { type: 'message', message: toMessageDto(message) };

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
