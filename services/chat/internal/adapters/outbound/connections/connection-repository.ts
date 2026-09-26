import { DeleteCommand, PutCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import type { ConnectionRepository } from '@chat/application/ports.js';
import { toAppError } from './errors.js';

/**
 * From the environment, because the table is per-environment
 * (`ott-connections-dev`, `ott-connections-prod`) and Terraform is what names
 * it. The default keeps integration tests against LocalStack working without
 * anything having to set it.
 *
 * Trimmed to `register`/`forget` (release #5, T7): `listForUsers` moved to
 * `services/realtime`'s own copy of this adapter, which reads the same table
 * to fan a message out. This one stays chat-ws's — connection lifecycle,
 * never delivery.
 */
const TABLE_NAME = process.env['CONNECTIONS_TABLE'] ?? 'ott-connections';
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
});
