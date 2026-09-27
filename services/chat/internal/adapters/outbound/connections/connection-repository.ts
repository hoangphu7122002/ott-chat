import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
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
 * never delivery. Release #7, T5 adds `recordHeartbeat`/`lastHeartbeatFor` —
 * presence by pull (D-10) reads and writes the same table, one more column,
 * no new store.
 */
const TABLE_NAME = process.env['CONNECTIONS_TABLE'] ?? 'ott-connections';
const TTL_ATTRIBUTE = 'expiresAt';
const HEARTBEAT_ATTRIBUTE = 'lastHeartbeat';
const TYPING_ATTRIBUTE = 'lastTypingAt';

/**
 * The same GSI `services/realtime`'s copy of this adapter already queries for
 * `listForUsers` (release #5, T7) — presence needs no index of its own, only
 * a new attribute on an item the table already has.
 */
const USER_INDEX = 'userId-index';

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
            // Connecting counts as present: a socket that just opened must
            // read as online without waiting for its first 60-second tick.
            [HEARTBEAT_ATTRIBUTE]: now.toISOString(),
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

  async recordHeartbeat(connectionId: string, now: Date): Promise<Result<void, AppError>> {
    try {
      await client.send(
        new UpdateCommand({
          TableName: TABLE_NAME,
          Key: { connectionId },
          UpdateExpression: 'SET #lastHeartbeat = :now',
          // Never recreate a connection `forget` already deleted — a
          // heartbeat racing a disconnect must lose, not resurrect a gone
          // connection with only a `connectionId` and a `lastHeartbeat`.
          ConditionExpression: 'attribute_exists(connectionId)',
          ExpressionAttributeNames: { '#lastHeartbeat': HEARTBEAT_ATTRIBUTE },
          ExpressionAttributeValues: { ':now': now.toISOString() },
        }),
      );
      return ok(undefined);
    } catch (error) {
      // Idempotent, same reasoning as `forget`: gone already is not an error.
      if (error instanceof ConditionalCheckFailedException) return ok(undefined);
      return err(toAppError('recordHeartbeat', error));
    }
  },

  /**
   * Release #7, T6. One conditional update is both the check and the write:
   * the item's own `lastTypingAt` is the rate-limit state, so there is no
   * second store and nothing to race between a read and a write.
   *
   * `attribute_exists(connectionId)` keeps this from resurrecting a
   * connection `forget` already deleted, the same guard `recordHeartbeat`
   * carries. A failed condition means either "gone" or "too soon" — both are
   * `false`, both mean send nothing, and neither is an error.
   */
  async tryRecordTyping(
    connectionId: string,
    now: Date,
    minIntervalMs: number,
  ): Promise<Result<boolean, AppError>> {
    const cutoff = new Date(now.getTime() - minIntervalMs).toISOString();
    try {
      await client.send(
        new UpdateCommand({
          TableName: TABLE_NAME,
          Key: { connectionId },
          UpdateExpression: 'SET #lastTypingAt = :now',
          ConditionExpression:
            'attribute_exists(connectionId) AND (attribute_not_exists(#lastTypingAt) OR #lastTypingAt <= :cutoff)',
          ExpressionAttributeNames: { '#lastTypingAt': TYPING_ATTRIBUTE },
          ExpressionAttributeValues: { ':now': now.toISOString(), ':cutoff': cutoff },
        }),
      );
      return ok(true);
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) return ok(false);
      return err(toAppError('tryRecordTyping', error));
    }
  },

  /**
   * Release #7, T6. Same GSI and the same TTL filter `lastHeartbeatFor` uses —
   * the table's own sweep is best-effort and lags, so a stale row must not be
   * handed back as somewhere to post.
   *
   * One query per user rather than a scan: `userId` is the index's hash key,
   * and the caller is a conversation's membership list, which D-11 caps at
   * under ten.
   */
  async ownerOf(connectionId: string): Promise<Result<string | null, AppError>> {
    try {
      const result = await client.send(new GetCommand({ TableName: TABLE_NAME, Key: { connectionId } }));
      const userId = result.Item?.['userId'];
      return ok(typeof userId === 'string' ? userId : null);
    } catch (error) {
      return err(toAppError('ownerOf', error));
    }
  },

  async listConnectionIdsFor(userIds: readonly string[]): Promise<Result<string[], AppError>> {
    if (userIds.length === 0) return ok([]);
    try {
      const nowSeconds = epochSeconds(new Date());
      const pages = await Promise.all(
        userIds.map((userId) =>
          client.send(
            new QueryCommand({
              TableName: TABLE_NAME,
              IndexName: USER_INDEX,
              KeyConditionExpression: 'userId = :userId',
              FilterExpression: 'attribute_not_exists(#ttl) OR #ttl > :now',
              ExpressionAttributeNames: { '#ttl': TTL_ATTRIBUTE },
              ExpressionAttributeValues: { ':userId': userId, ':now': nowSeconds },
            }),
          ),
        ),
      );
      return ok(pages.flatMap((page) => (page.Items ?? []).map((item) => item['connectionId'] as string)));
    } catch (error) {
      return err(toAppError('listConnectionIdsFor', error));
    }
  },

  async lastHeartbeatFor(userId: string): Promise<Result<Date | null, AppError>> {
    try {
      const nowSeconds = epochSeconds(new Date());
      const page = await client.send(
        new QueryCommand({
          TableName: TABLE_NAME,
          IndexName: USER_INDEX,
          KeyConditionExpression: 'userId = :userId',
          // Same reasoning as `services/realtime`'s copy of this query: the
          // table's own TTL sweep is best-effort and can lag for hours, so a
          // stale row must not be handed back before then.
          FilterExpression: 'attribute_not_exists(#ttl) OR #ttl > :now',
          ExpressionAttributeNames: { '#ttl': TTL_ATTRIBUTE },
          ExpressionAttributeValues: { ':userId': userId, ':now': nowSeconds },
        }),
      );

      // A user can hold more than one open connection (a phone and a laptop
      // tab) — "online" is the newest heartbeat among them, not any one
      // connection's alone.
      const heartbeats = (page.Items ?? []).map((item) =>
        new Date(item[HEARTBEAT_ATTRIBUTE] as string).getTime(),
      );
      return ok(heartbeats.length === 0 ? null : new Date(Math.max(...heartbeats)));
    } catch (error) {
      return err(toAppError('lastHeartbeatFor', error));
    }
  },
});
