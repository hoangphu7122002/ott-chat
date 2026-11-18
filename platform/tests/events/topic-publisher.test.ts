import { describe, expect, it } from 'vitest';
import type { PublishCommand } from '@aws-sdk/client-sns';
import { createTopicPublisher } from '@platform/events/topic-publisher.js';

const TOPIC = 'arn:aws:sns:ap-southeast-1:000000000000:ott-events-test-topic';

describe('createTopicPublisher', () => {
  it('publishes the event as JSON and copies its type onto the filterable message attribute', async () => {
    const sent: PublishCommand[] = [];
    const publisher = createTopicPublisher(
      {
        send: async (command: unknown) => {
          sent.push(command as PublishCommand);
          return {};
        },
      } as never,
      TOPIC,
    );

    const result = await publisher.publish({ type: 'AccountDeletionStepReported', userId: 'u1' } as never);

    expect(result.ok).toBe(true);
    expect(sent).toHaveLength(1);
    const input = sent[0]?.input;
    expect(input?.TopicArn).toBe(TOPIC);
    expect(JSON.parse(input?.Message ?? '{}')).toEqual({ type: 'AccountDeletionStepReported', userId: 'u1' });
    expect(input?.MessageAttributes?.['type']?.StringValue).toBe('AccountDeletionStepReported');
  });

  it('a failed publish is an error result, never a throw — the caller fails the record and SQS redelivers', async () => {
    const publisher = createTopicPublisher(
      {
        send: async () => {
          throw new Error('throttled');
        },
      } as never,
      TOPIC,
    );

    const result = await publisher.publish({ type: 'X' });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toContain('throttled');
  });
});
