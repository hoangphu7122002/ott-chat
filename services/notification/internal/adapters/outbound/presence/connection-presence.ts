import { QueryCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { err, ok, unavailable, type AppError, type Result } from '@ott/kernel';
import { PRESENCE_ONLINE_WINDOW_MS } from '@chat/contract/api/presence.js';
import type { OnlineUsers } from '@notification/application/ports.js';

/** The same table and attribute names as `chat-ws`'s writer and `realtime`'s readers. */
const TABLE_NAME = process.env['CONNECTIONS_TABLE'] ?? 'ott-connections';
const USER_INDEX = 'userId-index';
const TTL_ATTRIBUTE = 'expiresAt';
const HEARTBEAT_ATTRIBUTE = 'lastHeartbeat';

/** Queries in flight at once: a group's audience is tens of people, and each query is one cheap index read. */
const CONCURRENCY = 10;

const epochSeconds = (date: Date): number => Math.floor(date.getTime() / 1000);

/**
 * D-189 — `OnlineUsers` over the `ott-connections` DynamoDB table, **read-only**: the function's
 * role is granted `dynamodb:Query` on the table's `userId-index` and nothing else
 * (`terraform/live/dev/push.tf`). This is the one resource notification shares with chat-ws;
 * a table of its own would be a second copy of presence to keep right.
 *
 * "Online" is exactly D-181's: a connection row with a heartbeat inside the presence window
 * and an unexpired TTL, so a killed app's lingering row stops counting after two minutes
 * instead of silencing that person's phone until the table's lagging TTL sweep removes it.
 *
 * One `Query` per person, not a `Scan`: the audience is a conversation's members, and a fresh
 * answer about each is what decides whether to wake a phone. (realtime's presence push scans
 * and caches because it asks about a few hundred friends per event.)
 */
export const createConnectionPresence = (
  client: DynamoDBDocumentClient,
  now: () => Date = () => new Date(),
): OnlineUsers => ({
  async whoIsOnline(userIds): Promise<Result<ReadonlySet<string>, AppError>> {
    const unique = [...new Set(userIds)];
    const online = new Set<string>();
    try {
      const at = now();
      const since = new Date(at.getTime() - PRESENCE_ONLINE_WINDOW_MS).toISOString();
      for (let i = 0; i < unique.length; i += CONCURRENCY) {
        const batch = unique.slice(i, i + CONCURRENCY);
        const pages = await Promise.all(
          batch.map((userId) =>
            client.send(
              new QueryCommand({
                TableName: TABLE_NAME,
                IndexName: USER_INDEX,
                KeyConditionExpression: 'userId = :userId',
                FilterExpression: '#lastHeartbeat >= :since AND (attribute_not_exists(#ttl) OR #ttl > :now)',
                ExpressionAttributeNames: { '#lastHeartbeat': HEARTBEAT_ATTRIBUTE, '#ttl': TTL_ATTRIBUTE },
                ExpressionAttributeValues: { ':userId': userId, ':since': since, ':now': epochSeconds(at) },
                ProjectionExpression: 'connectionId',
              }),
            ),
          ),
        );
        batch.forEach((userId, index) => {
          if ((pages[index]?.Items ?? []).length > 0) online.add(userId);
        });
      }
      return ok(online);
    } catch {
      return err(unavailable('could not read who is connected'));
    }
  },
});
