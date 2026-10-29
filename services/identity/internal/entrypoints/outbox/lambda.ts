import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { relayOutbox, sql } from '@ott/platform/postgres';

/**
 * Drains `identity.outbox` to the event bus (D-130). Invoked by an EventBridge
 * schedule, once a minute — so a change reaches another service's copy within
 * about a minute, which is what D-129 accepts in exchange for not reading this
 * service's tables.
 *
 * Message attribute `type` is set as chat's inline publisher sets it, so a
 * subscription can filter on it. A failed publish throws, so it shows as a
 * Lambda error and trips the function's Errors alarm; the count is the return
 * value, visible on a manual invoke.
 */
const topicArn = process.env['EVENTS_TOPIC_ARN'];
if (topicArn === undefined || topicArn === '') throw new Error('EVENTS_TOPIC_ARN is not set');

const sns = new SNSClient({});
const BATCH = 100;
const MAX_BATCHES = 10;

export const handler = async (): Promise<{ published: number }> => {
  let total = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const { published } = await relayOutbox(
      sql,
      'identity',
      async (event) => {
        await sns.send(
          new PublishCommand({
            TopicArn: topicArn,
            Message: JSON.stringify(event.payload),
            MessageAttributes: { type: { DataType: 'String', StringValue: event.type } },
          }),
        );
      },
      { batchSize: BATCH },
    );
    total += published;
    if (published < BATCH) break;
  }
  return { published: total };
};
