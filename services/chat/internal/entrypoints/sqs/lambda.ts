import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { SNSClient } from '@aws-sdk/client-sns';
import { systemClock } from '@ott/kernel';
import { createTopicPublisherFromArn } from '@ott/platform/events';
import { db } from '@ott/platform/postgres';
import { createConnectionRepository } from '@chat/adapters/outbound/connections/connection-repository.js';
import { createEventPublisher } from '@chat/adapters/outbound/events/event-publisher.js';
import { createAccountErasureStore } from '@chat/adapters/outbound/store/account-erasure-store.js';
import { createDirectoryWriter } from '@chat/adapters/outbound/store/directory-writer.js';
import { createEventEnricher } from '@chat/adapters/outbound/store/event-enricher.js';
import { createTransactionRunner } from '@chat/adapters/outbound/store/transaction-runner.js';
import { createHandler } from './main.js';

/**
 * Built once per container, at module load (AGENTS rule 8).
 *
 * D-147: `EVENTS_TOPIC_ARN` is required — the step report goes back to identity
 * through the bus, and so do the "left" / "ownership transferred" lines an
 * erased account's groups get. A consumer that cannot report would erase and
 * then fail every record, so it fails at cold start instead (and the deploy
 * script rolls back).
 */
const topicArn = process.env['EVENTS_TOPIC_ARN'];
if (topicArn === undefined || topicArn === '') throw new Error('EVENTS_TOPIC_ARN is not set');

const reports = createTopicPublisherFromArn(topicArn);

export const handler = createHandler({
  directory: createDirectoryWriter(db),
  deletion: {
    transaction: createTransactionRunner(db),
    events: createEventPublisher(new SNSClient({}), topicArn, createEventEnricher(db)),
    erasure: createAccountErasureStore(db),
    connections: createConnectionRepository(DynamoDBDocumentClient.from(new DynamoDBClient({}))),
    reporter: { report: (event) => reports.publish(event) },
    clock: systemClock,
  },
});
