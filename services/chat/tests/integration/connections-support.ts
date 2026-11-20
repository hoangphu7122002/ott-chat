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

/** Same table `scripts/localstack-init/01-resources.sh` creates for `make dev-up`. */
export const CONNECTIONS_TABLE = 'ott-connections';

/**
 * LocalStack (`make dev-up`). Credentials are dummy — LocalStack does not
 * check them, but the SDK still refuses to run with none configured at all.
 */
const raw = new DynamoDBClient({
  endpoint: 'http://127.0.0.1:4566',
  region: 'ap-southeast-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
});

export const client = DynamoDBDocumentClient.from(raw);

/**
 * `01-resources.sh` already creates this table, but without TTL enabled —
 * and T4 (Terraform, the real `ott-connections-dev`) has not run yet either.
 * This ticket's own tests must not wait on either: idempotent against both
 * — the table already existing, and TTL already being enabled.
 */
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

  // Best-effort: `listForUsers` filters an expired row itself (the native TTL
  // sweep is async and can lag for hours in real AWS, and LocalStack does not
  // reliably emulate it at all), so a table-level enable that loses a race
  // against a concurrent worker doing the same thing is not worth failing
  // the suite over — swallow it rather than treat it as this ticket's error.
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
