import { QueryCommand, ScanCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import type { OnlineConnection, PresenceConnections } from '@realtime/application/ports.js';
import { toAppError } from './errors.js';

/** The same table and attribute names as `connection-repository.ts` and chat-ws's writer. */
const TABLE_NAME = process.env['CONNECTIONS_TABLE'] ?? 'ott-connections';
const USER_INDEX = 'userId-index';
const TTL_ATTRIBUTE = 'expiresAt';
const HEARTBEAT_ATTRIBUTE = 'lastHeartbeat';

/** A bound on one scan (1 MB a page), so a table that grew unexpectedly cannot hold an invocation. */
const SCAN_PAGE_CAP = 50;

const epochSeconds = (date: Date): number => Math.floor(date.getTime() / 1000);

/**
 * FR-3.10, D-181 — presence reads of the `ott-connections` table, for the push.
 *
 * `listOnline` is **a Scan on purpose** (the reasoning is on chat's `listOnlineUserIds`, the
 * twin of this): the audience of a presence change is up to a few hundred friends, and "which
 * of them have a socket" through `userId-index` is one Query each, per event. One read of the
 * whole (small, on-demand-billed, TTL'd) table, kept 15 s by the caller, serves every event.
 * The filter is what keeps it right while rows expire: a row of a closed socket outlives it
 * until `$disconnect` or the lagging TTL sweep, so the heartbeat bound and `expiresAt` decide.
 *
 * `hasLiveConnection` is one Query on `userId-index`: a fresh answer about one person, which is
 * what "is the event still true" needs and a cached scan could not give.
 */
export const createPresenceConnections = (client: DynamoDBDocumentClient): PresenceConnections => ({
  async listOnline(since: Date): Promise<Result<OnlineConnection[], AppError>> {
    try {
      const nowSeconds = epochSeconds(new Date());
      const online: OnlineConnection[] = [];
      let startKey: Record<string, unknown> | undefined;
      let pages = 0;
      do {
        const page = await client.send(
          new ScanCommand({
            TableName: TABLE_NAME,
            ProjectionExpression: 'userId, connectionId',
            FilterExpression: '#lastHeartbeat >= :since AND (attribute_not_exists(#ttl) OR #ttl > :now)',
            ExpressionAttributeNames: { '#lastHeartbeat': HEARTBEAT_ATTRIBUTE, '#ttl': TTL_ATTRIBUTE },
            ExpressionAttributeValues: { ':since': since.toISOString(), ':now': nowSeconds },
            ...(startKey === undefined ? {} : { ExclusiveStartKey: startKey }),
          }),
        );
        for (const item of page.Items ?? []) {
          const userId = item['userId'];
          const connectionId = item['connectionId'];
          if (typeof userId === 'string' && typeof connectionId === 'string') {
            online.push({ userId, connectionId });
          }
        }
        startKey = page.LastEvaluatedKey;
        pages += 1;
      } while (startKey !== undefined && pages < SCAN_PAGE_CAP);
      return ok(online);
    } catch (error) {
      return err(toAppError('listOnline', error));
    }
  },

  async hasLiveConnection(userId: string, since: Date): Promise<Result<boolean, AppError>> {
    try {
      const nowSeconds = epochSeconds(new Date());
      const page = await client.send(
        new QueryCommand({
          TableName: TABLE_NAME,
          IndexName: USER_INDEX,
          KeyConditionExpression: 'userId = :userId',
          FilterExpression: '#lastHeartbeat >= :since AND (attribute_not_exists(#ttl) OR #ttl > :now)',
          ExpressionAttributeNames: { '#lastHeartbeat': HEARTBEAT_ATTRIBUTE, '#ttl': TTL_ATTRIBUTE },
          ExpressionAttributeValues: { ':userId': userId, ':since': since.toISOString(), ':now': nowSeconds },
        }),
      );
      return ok((page.Items ?? []).length > 0);
    } catch (error) {
      return err(toAppError('hasLiveConnection', error));
    }
  },
});
