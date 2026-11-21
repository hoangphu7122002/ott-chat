import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { systemClock } from '@ott/kernel';
import { createTopicPublisherFromArn } from '@ott/platform/events';
import { db } from '@ott/platform/postgres';
import { createParameterReader } from '@ott/platform/ssm';
import { createConnectionPresence } from '@notification/adapters/outbound/presence/connection-presence.js';
import { createFcmSender, noopPushSender } from '@notification/adapters/outbound/push/fcm-sender.js';
import {
  createWebPushSender,
  noopWebPushSender,
} from '@notification/adapters/outbound/push/web-push-sender.js';
import { createDeviceRepository } from '@notification/adapters/outbound/store/device-repository.js';
import { createAccountErasure } from '@notification/adapters/outbound/store/account-erasure.js';
import { createEventStore } from '@notification/adapters/outbound/store/event-store.js';
import { createPreferenceRepository } from '@notification/adapters/outbound/store/preference-repository.js';
import { createNotificationRepository } from '@notification/adapters/outbound/store/notification-repository.js';
import { createHandler } from './main.js';

/**
 * What AWS actually invokes: the SQS trigger for the `notification` queue
 * (T5's infra). Separate from `main.ts` so the handler factory stays
 * unit-testable with fakes — importing this module opens a database
 * connection, and a test should not have to.
 *
 * `db` is built once per container, at module load, not per invocation
 * (AGENTS rule 8) — see `platform/src/postgres/client.ts` for why `max: 1`
 * is not optional under Supavisor's transaction-mode pooler.
 *
 * D-147: `EVENTS_TOPIC_ARN` is required — an account-deletion step is reported
 * back to identity through the bus. Without it every such record would erase
 * and then fail, so the function fails at cold start instead.
 */
const topicArn = process.env['EVENTS_TOPIC_ARN'];
if (topicArn === undefined || topicArn === '') throw new Error('EVENTS_TOPIC_ARN is not set');

const reports = createTopicPublisherFromArn(topicArn);

/**
 * D-189 — the phone-notification channel. `FCM_SSM_PREFIX` is a pointer, not a secret (the
 * environment is capped at 4 KB, as for `CALL_CF_TURN_SSM_PREFIX`): the service-account key is
 * read from `<prefix>/fcm-service-account-json` at run time and cached in the container. With no
 * pointer, or no parameter behind it, the sender is a no-op and pushes are skipped, so this
 * function runs unchanged before the Firebase project exists.
 *
 * D-191 — Web Push reuses the same pointer (one prefix, no new environment budget): the VAPID pair is
 * read from `<prefix>/vapid-public` and `<prefix>/vapid-private` at run time and cached, and the
 * contact the push services see is `VAPID_SUBJECT` (a `mailto:` or `https:` URL, ~30 bytes). With no
 * pointer, no parameters or no subject the web sender is a no-op, so this runs unchanged before
 * `scripts/gen-vapid.sh` has been run and its output stored.
 */
const events = createEventStore(db);
const fcmPrefix = process.env['FCM_SSM_PREFIX'];
const readParameter = createParameterReader(new SSMClient({}));

export const handler = createHandler({
  events,
  notifications: createNotificationRepository(db),
  clock: systemClock,
  deletion: {
    erasure: createAccountErasure(db),
    reporter: { report: (event) => reports.publish(event) },
    clock: systemClock,
  },
  push: {
    events,
    devices: createDeviceRepository(db),
    preferences: createPreferenceRepository(db),
    online: createConnectionPresence(DynamoDBDocumentClient.from(new DynamoDBClient({}))),
    sender:
      fcmPrefix === undefined || fcmPrefix === ''
        ? noopPushSender
        : createFcmSender({
            readServiceAccountJson: () => readParameter(`${fcmPrefix}/fcm-service-account-json`),
          }),
    webPush:
      fcmPrefix === undefined || fcmPrefix === ''
        ? noopWebPushSender
        : createWebPushSender({
            readVapidKeys: async () => ({
              publicKey: await readParameter(`${fcmPrefix}/vapid-public`),
              privateKey: await readParameter(`${fcmPrefix}/vapid-private`),
            }),
            subject: process.env['VAPID_SUBJECT'],
          }),
    clock: systemClock,
  },
});
