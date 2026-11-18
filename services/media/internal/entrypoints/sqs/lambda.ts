import { systemClock } from '@ott/kernel';
import { createTopicPublisherFromArn } from '@ott/platform/events';
import { createObjectPurgerFromConfig } from '@ott/platform/storage';
import { createHandler } from './main.js';

/**
 * Built once per container, at module load (AGENTS rule 8). Both variables are
 * required: without the bucket there is nothing to purge, without the topic the
 * step cannot be reported — so a misconfigured function fails at cold start,
 * where the deploy script's alarm watch rolls it back, not on every record.
 */
const bucket = process.env['MEDIA_BUCKET'];
if (bucket === undefined || bucket === '') throw new Error('MEDIA_BUCKET is not set');
const topicArn = process.env['EVENTS_TOPIC_ARN'];
if (topicArn === undefined || topicArn === '') throw new Error('EVENTS_TOPIC_ARN is not set');

const reports = createTopicPublisherFromArn(topicArn);

export const handler = createHandler({
  objects: createObjectPurgerFromConfig({ bucket }),
  reporter: { report: (event) => reports.publish(event) },
  clock: systemClock,
});
