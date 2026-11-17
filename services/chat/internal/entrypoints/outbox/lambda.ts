import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { relayOutbox, sql } from '@ott/platform/postgres';

/**
 * Drains `chat.outbox` to the event bus (D-130). Two things invoke it (D-144):
 * the chat HTTP function, asynchronously, right after a committed change that
 * wrote an outbox row — so another service's copy follows within seconds — and
 * an hourly EventBridge schedule, the safety net for a wake that was lost. It is
 * not polled more often: a minute poll kept chat's Neon compute awake round the
 * clock and spent the free plan's quota in 17 days.
 *
 * Invocations can overlap (a burst of writes); `relayOutbox` locks the rows it
 * takes (`for update skip locked`), so overlapping runs split the backlog and
 * publish each event once.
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
      'chat',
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
