import { DeleteCommand, QueryCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import type { ConnectionRepository } from '@realtime/application/ports.js';
import type { Connection } from '@realtime/domain/connection.js';
import { toAppError } from './errors.js';

/**
 * The same `ott-connections` table `chat-ws` registers into — this is a new
 * adapter reading a shared resource, never an import of chat's code. (Its
 * Postgres tables are no longer read at all — the events carry that state,
 * D-129 — so this DynamoDB table is the one shared resource left.)
 * `chat-ws` keeps owning `register` (T7 draws the line at delivery, not
 * connection lifecycle); this adapter only ever reads and evicts.
 */
const TABLE_NAME = process.env['CONNECTIONS_TABLE'] ?? 'ott-connections';
const USER_INDEX = 'userId-index';
const TTL_ATTRIBUTE = 'expiresAt';

const epochSeconds = (date: Date): number => Math.floor(date.getTime() / 1000);

/**
 * DynamoDB, on LocalStack for `make dev-up` (chat's T4 Terraform provisions
 * the real `ott-connections-dev`). Takes the document client as a
 * constructor argument — never a module singleton, same rule every outbound
 * adapter here follows.
 */
export const createConnectionRepository = (client: DynamoDBDocumentClient): ConnectionRepository => ({
  async listForUsers(userIds: readonly string[]): Promise<Result<Connection[], AppError>> {
    if (userIds.length === 0) return ok([]); // no round trip for an empty list

    try {
      const nowSeconds = epochSeconds(new Date());
      const pages = await Promise.all(
        userIds.map((userId) =>
          client.send(
            new QueryCommand({
              TableName: TABLE_NAME,
              IndexName: USER_INDEX,
              KeyConditionExpression: 'userId = :userId',
              // The table's own TTL sweep is best-effort and can lag for
              // hours — a stale row must not be handed back before then.
              FilterExpression: 'attribute_not_exists(#ttl) OR #ttl > :now',
              ExpressionAttributeNames: { '#ttl': TTL_ATTRIBUTE },
              ExpressionAttributeValues: { ':userId': userId, ':now': nowSeconds },
            }),
          ),
        ),
      );

      // Trusted, not re-validated: `chat-ws`'s `register` is the only writer
      // and always writes these three as plain strings — same trust
      // boundary `chat`'s own copy of this adapter used.
      const connections: Connection[] = pages.flatMap((page) =>
        (page.Items ?? []).map((item) => ({
          userId: item.userId as string,
          connectionId: item.connectionId as string,
          connectedAt: new Date(item.connectedAt as string),
        })),
      );
      return ok(connections);
    } catch (error) {
      return err(toAppError('listForUsers', error));
    }
  },

  async forget(connectionId: string): Promise<Result<void, AppError>> {
    try {
      // DeleteItem does not error when the key is already gone — that alone
      // is the idempotency this port's docstring requires.
      await client.send(new DeleteCommand({ TableName: TABLE_NAME, Key: { connectionId } }));
      return ok(undefined);
    } catch (error) {
      return err(toAppError('forget', error));
    }
  },
});
