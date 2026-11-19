import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { PutCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import type { CallAnswerClaims } from '@chat/application/ports.js';
import { toAppError } from './errors.js';

/** The connections table, as `connection-repository.ts` names it: this adds an item kind, not a table. */
const TABLE_NAME = process.env['CONNECTIONS_TABLE'] ?? 'ott-connections';
const TTL_ATTRIBUTE = 'expiresAt';

/**
 * A claim is only ever read by the answer that follows within seconds; ten minutes is far past
 * any ring (45 s) and call setup (30 s), and the table's TTL sweep removes the item after.
 */
const CLAIM_TTL_SECONDS = 10 * 60;

/** A prefix no API Gateway connection id can have (those are opaque, `=`-terminated tokens). */
const CLAIM_KEY_PREFIX = 'call-answer#';

/**
 * BUG-008 — who answered a call first, in the connections table (`CallAnswerClaims`).
 *
 * One conditional `PutItem` is both the check and the write, so two answers landing on two
 * containers in the same millisecond still have exactly one winner — the property an in-process
 * map cannot give. **Same table, a different kind of item**: the key is `call-answer#<conversation>#<call>`,
 * and the item has no `userId`, so it never appears in the `userId-index` that `listConnectionIdsFor`
 * and presence read, and carries the table's TTL attribute so it expires on its own. Using the
 * existing table needs no Terraform and no new IAM: the chat socket role already writes to it.
 *
 * The condition also lets the **same** connection claim again (a retransmitted frame is still the
 * winner) and treats an expired-but-unswept item as absent, as the connection reads do.
 */
export const createCallAnswerClaims = (client: DynamoDBDocumentClient): CallAnswerClaims => ({
  async claim(
    conversationId: string,
    callId: string,
    connectionId: string,
  ): Promise<Result<'won' | 'lost', AppError>> {
    const nowSeconds = Math.floor(Date.now() / 1000);
    try {
      await client.send(
        new PutCommand({
          TableName: TABLE_NAME,
          Item: {
            connectionId: `${CLAIM_KEY_PREFIX}${conversationId}#${callId}`,
            claimedBy: connectionId,
            [TTL_ATTRIBUTE]: nowSeconds + CLAIM_TTL_SECONDS,
          },
          ConditionExpression: 'attribute_not_exists(connectionId) OR claimedBy = :by OR #ttl <= :now',
          ExpressionAttributeNames: { '#ttl': TTL_ATTRIBUTE },
          ExpressionAttributeValues: { ':by': connectionId, ':now': nowSeconds },
        }),
      );
      return ok('won');
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) return ok('lost');
      return err(toAppError('claimCallAnswer', error));
    }
  },
});
