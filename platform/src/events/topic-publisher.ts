import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';

/**
 * Puts one JSON event on the event bus's SNS topic. No business meaning: it
 * knows nothing of which events exist or who listens (AGENTS rule 19), only
 * that an event has a `type`, which it copies onto the message attribute a
 * subscription can filter on — the shape every publisher here uses.
 *
 * Never throws: a failed publish is an `err`. A consumer that publishes as the
 * last step of its work returns that failure as a batch item failure, so the
 * message is redelivered and the (idempotent) work and the publish run again.
 */
export interface TopicPublisher {
  publish(event: { readonly type: string }): Promise<Result<void, AppError>>;
}

/** Takes the client as an argument, so a unit test can hand it a fake. */
export const createTopicPublisher = (client: Pick<SNSClient, 'send'>, topicArn: string): TopicPublisher => ({
  async publish(event) {
    try {
      await client.send(
        new PublishCommand({
          TopicArn: topicArn,
          Message: JSON.stringify(event),
          MessageAttributes: { type: { DataType: 'String', StringValue: event.type } },
        }),
      );
      return ok(undefined);
    } catch (error) {
      const name = error instanceof Error ? error.name : undefined;
      const message = error instanceof Error ? error.message : 'unknown SNS error';
      return err(
        appError(
          ErrorCode.Internal,
          `publish: ${message}`,
          name === undefined ? undefined : { errorName: name },
        ),
      );
    }
  },
});

/**
 * Builds the SNS client too, so a caller in another package never names
 * `SNSClient` (two copies of the SDK in two packages fail to typecheck against
 * each other — see `createPublicObjectStoreFromConfig`).
 */
export const createTopicPublisherFromArn = (topicArn: string): TopicPublisher =>
  createTopicPublisher(new SNSClient({}), topicArn);
