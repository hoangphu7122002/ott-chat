import {
  CreateTableCommand,
  DescribeTimeToLiveCommand,
  DynamoDBClient,
  ResourceInUseException,
  UpdateTimeToLiveCommand,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { uuidv7 } from '@ott/kernel';

/**
 * Same physical table `chat`'s own `connections-support.ts` sets up — this
 * is a second, independent copy of the setup helper (each service's tests
 * stand on their own), not an import of chat's test code. `chat-ws` remains
 * the only writer of `register`; this suite only reads and evicts.
 */
export const CONNECTIONS_TABLE = 'ott-connections';

const raw = new DynamoDBClient({
  endpoint: 'http://127.0.0.1:4566',
  region: 'ap-southeast-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
});

export const client = DynamoDBDocumentClient.from(raw);

export const ensureTableReady = async (): Promise<void> => {
  try {
    await raw.send(
      new CreateTableCommand({
        TableName: CONNECTIONS_TABLE,
        AttributeDefinitions: [
          { AttributeName: 'connectionId', AttributeType: 'S' },
          { AttributeName: 'userId', AttributeType: 'S' },
        ],
        KeySchema: [{ AttributeName: 'connectionId', KeyType: 'HASH' }],
        GlobalSecondaryIndexes: [
          {
            IndexName: 'userId-index',
            KeySchema: [{ AttributeName: 'userId', KeyType: 'HASH' }],
            Projection: { ProjectionType: 'ALL' },
          },
        ],
        BillingMode: 'PAY_PER_REQUEST',
      }),
    );
    await waitUntilTableExists({ client: raw, maxWaitTime: 30 }, { TableName: CONNECTIONS_TABLE });
  } catch (error) {
    if (!(error instanceof ResourceInUseException)) throw error;
  }

  // Best-effort, see `chat`'s copy of this helper for why a lost race here
  // is not worth failing the suite over.
  try {
    const ttl = await raw.send(new DescribeTimeToLiveCommand({ TableName: CONNECTIONS_TABLE }));
    if (ttl.TimeToLiveDescription?.TimeToLiveStatus === 'DISABLED') {
      await raw.send(
        new UpdateTimeToLiveCommand({
          TableName: CONNECTIONS_TABLE,
          TimeToLiveSpecification: { AttributeName: 'expiresAt', Enabled: true },
        }),
      );
    }
  } catch {
    // best-effort, see above
  }
};

/**
 * Registers a connection directly (this suite has no `register` of its own —
 * that stays `chat-ws`'s job — so it writes the row the same shape
 * `chat`'s adapter does, to set up fixtures for `listForUsers`/`forget`).
 */
export const registerConnection = async (userId: string, connectionId: string, now: Date): Promise<void> => {
  await client.send(
    new PutCommand({
      TableName: CONNECTIONS_TABLE,
      Item: {
        connectionId,
        userId,
        connectedAt: now.toISOString(),
        expiresAt: Math.floor((now.getTime() + 24 * 60 * 60 * 1000) / 1000),
      },
    }),
  );
};

/**
 * A connection row with an explicit heartbeat and TTL, shaped like chat's `register` writes it, for
 * the presence reads (FR-3.10): `expiresAt` may be in the past to model a row the TTL sweep has not
 * removed yet.
 */
export const putConnectionRow = async (row: {
  readonly connectionId: string;
  readonly userId: string;
  readonly lastHeartbeat: Date;
  readonly expiresAt?: Date;
}): Promise<void> => {
  await client.send(
    new PutCommand({
      TableName: CONNECTIONS_TABLE,
      Item: {
        connectionId: row.connectionId,
        userId: row.userId,
        connectedAt: row.lastHeartbeat.toISOString(),
        lastHeartbeat: row.lastHeartbeat.toISOString(),
        expiresAt: Math.floor((row.expiresAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000)).getTime() / 1000),
      },
    }),
  );
};

export const testUserId = (): string => uuidv7();
export const testConnectionId = (): string => uuidv7();
