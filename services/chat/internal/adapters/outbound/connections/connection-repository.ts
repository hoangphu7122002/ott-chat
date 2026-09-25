import { DeleteCommand, PutCommand, QueryCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import type { Connection } from '@chat/domain/connection.js';
import type { ConnectionRepository } from '@chat/application/ports.js';
import { toAppError } from './errors.js';

/**
 * From the environment, because the table is per-environment
 * (`ott-connections-dev`, `ott-connections-prod`) and Terraform is what names
 * it. The default keeps integration tests against LocalStack working without
 * anything having to set it.
 */
const TABLE_NAME = process.env['CONNECTIONS_TABLE'] ?? 'ott-connections';
const USER_INDEX = 'userId-index';
const TTL_ATTRIBUTE = 'expiresAt';

/** How long a registered connection is kept before it is treated as stale and excluded from reads. */
const TTL_WINDOW_MS = 24 * 60 * 60 * 1000;

const epochSeconds = (date: Date): number => Math.floor(date.getTime() / 1000);

/**
 * DynamoDB, on LocalStack for `make dev-up` (T4's Terraform provisions the
 * real `ott-connections-dev`). Takes the document client as a constructor
 * argument — never a module singleton (same rule every outbound adapter
 * here follows, see `store/membership-repository.ts` for the Postgres one).
 */
export const createConnectionRepository = (client: DynamoDBDocumentClient): ConnectionRepository => ({
  async register(userId: string, connectionId: string, now: Date): Promise<Result<void, AppError>> {
    try {
      await client.send(
        new PutCommand({
          TableName: TABLE_NAME,
          Item: {
            connectionId,
            userId,
            connectedAt: now.toISOString(),
            [TTL_ATTRIBUTE]: epochSeconds(new Date(now.getTime() + TTL_WINDOW_MS)),
          },
        }),
      );
      return ok(undefined);
    } catch (error) {
      return err(toAppError('register', error));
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

      // The document client returns each attribute as `NativeAttributeValue`
      // (a broad union); the cast below is trusted, not re-validated,
      // because `register` above is the only writer and always writes these
      // three as plain strings — same trust boundary `store/rows.ts` uses
      // for its own writer-trusted columns.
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
});
