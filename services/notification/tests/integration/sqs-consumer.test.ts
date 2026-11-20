import { describe, expect, it } from 'vitest';
import { ok, systemClock, uuidv7 } from '@ott/kernel';
import type { AccountDeletionStepReportedEvent } from '@identity/contract/events/account-deletion-step-reported.js';
import { createAccountErasure } from '@notification/adapters/outbound/store/account-erasure.js';
import { webPushDeviceKey } from '@notification/domain/device.js';
import { createDeviceRepository } from '@notification/adapters/outbound/store/device-repository.js';
import { createEventStore } from '@notification/adapters/outbound/store/event-store.js';
import { createNotificationRepository } from '@notification/adapters/outbound/store/notification-repository.js';
import type { PushPayload } from '@notification/domain/push-message.js';
import { createHandler } from '@notification/entrypoints/sqs/main.js';
import { db, sql } from './support.js';

/**
 * The SQS consumer end to end over notification's own database (D-184): the record the queue
 * delivers, the real repositories, the real `public.processed_events`. Nothing here is faked
 * but the topic the deletion report would be published to.
 *
 * The point of a database per service is that this consumer needs nothing outside its own — no
 * identity table, no chat table — so a `MessageSent` event and an `AccountDeleted` event are enough.
 */
const reports: AccountDeletionStepReportedEvent[] = [];
const events = createEventStore(db);
const devices = createDeviceRepository(db);
const online = new Set<string>();
const sent: { token: string; payload: PushPayload }[] = [];
const sentWeb: string[] = [];
const deadTokens = new Set<string>();
const handler = createHandler({
  events,
  notifications: createNotificationRepository(db),
  clock: systemClock,
  deletion: {
    erasure: createAccountErasure(db),
    reporter: {
      report: async (event) => {
        reports.push(event);
        return ok(undefined);
      },
    },
    clock: systemClock,
  },
  // D-189 — the real devices table and event store; the connections table and FCM are faked.
  push: {
    events,
    devices,
    online: { whoIsOnline: async (ids) => ok(new Set(ids.filter((id) => online.has(id)))) },
    sender: {
      send: async (token, payload) => {
        sent.push({ token, payload });
        return deadTokens.has(token) ? 'unregistered' : 'sent';
      },
    },
    // D-191 — a Web Push device is the same row in the same table; the push service is faked.
    webPush: {
      send: async (subscription) => {
        sentWeb.push(subscription.endpoint);
        return deadTokens.has(subscription.endpoint) ? 'unregistered' : 'sent';
      },
    },
    clock: systemClock,
  },
});

const record = (body: unknown, messageId = uuidv7()) => ({ messageId, body: JSON.stringify(body) });

const messageSent = (senderId: string, memberIds: string[]) => ({
  type: 'MessageSent',
  eventId: uuidv7(),
  occurredAt: new Date().toISOString(),
  messageId: uuidv7(),
  conversationId: uuidv7(),
  senderId,
  kind: 'text',
  preview: 'xin chào',
  memberIds,
});

const inbox = async (recipientId: string): Promise<{ message_id: string; deleted_at: Date | null }[]> =>
  sql`select message_id, deleted_at from notification.notifications where recipient_id = ${recipientId}`;

const claims = async (eventId: string): Promise<string[]> =>
  (
    await sql<{ handler: string }[]>`select handler from public.processed_events where event_id = ${eventId}`
  ).map((row) => row.handler);

describe('notification SQS consumer over its own database', () => {
  it('writes one notification per recipient, not the sender, and claims the event once', async () => {
    const [sender, a, b] = [uuidv7(), uuidv7(), uuidv7()];
    const event = messageSent(sender, [sender, a, b]);

    const first = await handler({ Records: [record(event)] });

    expect(first).toEqual({ batchItemFailures: [] });
    expect((await inbox(a)).map((n) => n.message_id)).toEqual([event.messageId]);
    expect((await inbox(b)).map((n) => n.message_id)).toEqual([event.messageId]);
    expect(await inbox(sender)).toEqual([]);
    expect(await claims(event.eventId)).toEqual(['notification']);
  });

  it('is idempotent: the same record delivered again changes nothing (AGENTS rule 9)', async () => {
    const [sender, a] = [uuidv7(), uuidv7()];
    const event = messageSent(sender, [sender, a]);

    await handler({ Records: [record(event)] });
    const again = await handler({ Records: [record(event, 'redelivered')] });

    expect(again).toEqual({ batchItemFailures: [] });
    expect(await inbox(a)).toHaveLength(1);
    expect(await claims(event.eventId)).toEqual(['notification']);
  });

  it('answers a malformed record with batchItemFailures and still applies the rest of the batch', async () => {
    const [sender, a] = [uuidv7(), uuidv7()];
    const event = messageSent(sender, [sender, a]);

    const response = await handler({
      Records: [{ messageId: 'bad', body: '{not json' }, record(event, 'good')],
    });

    expect(response).toEqual({ batchItemFailures: [{ itemIdentifier: 'bad' }] });
    expect(await inbox(a)).toHaveLength(1);
  });

  it('AccountDeleted erases what was addressed to the account and reports the step done (D-147)', async () => {
    const [gone, other] = [uuidv7(), uuidv7()];
    await handler({ Records: [record(messageSent(other, [other, gone]))] });
    expect(await inbox(gone)).toHaveLength(1);
    const deleted = {
      type: 'AccountDeleted',
      eventId: uuidv7(),
      occurredAt: new Date().toISOString(),
      userId: gone,
    };

    const response = await handler({ Records: [record(deleted)] });

    expect(response).toEqual({ batchItemFailures: [] });
    expect((await inbox(gone)).every((n) => n.deleted_at !== null)).toBe(true);
    expect(reports.some((r) => r.userId === gone && r.step === 'notification' && r.outcome === 'done')).toBe(
      true,
    );
  });

  describe('the phone-notification channel (D-189)', () => {
    const pushEvent = (senderId: string, audience: string[]) => ({
      ...messageSent(senderId, [senderId, ...audience]),
      pushAudienceIds: audience,
      senderName: 'Ada',
    });
    const device = (userId: string): Promise<string> => {
      const token = `device-${uuidv7()}`;
      return devices
        .register(
          {
            userId,
            token,
            provider: 'fcm',
            platform: 'android',
            appVersion: null,
            webPush: null,
            now: new Date(),
          },
          10,
        )
        .then(() => token);
    };

    it('pushes to a registered, offline recipient, once per event even when SQS delivers it twice', async () => {
      const [sender, recipient] = [uuidv7(), uuidv7()];
      const token = await device(recipient);
      sent.length = 0;
      const body = pushEvent(sender, [recipient]);

      await handler({ Records: [record(body)] });
      await handler({ Records: [record(body)] });

      expect(sent.filter((s) => s.token === token)).toHaveLength(1);
    });

    it('does not push to a recipient with an open socket', async () => {
      const [sender, recipient] = [uuidv7(), uuidv7()];
      const token = await device(recipient);
      online.add(recipient);
      sent.length = 0;

      await handler({ Records: [record(pushEvent(sender, [recipient]))] });

      expect(sent.filter((s) => s.token === token)).toHaveLength(0);
      online.delete(recipient);
    });

    it('pushes to a Web Push device through the web sender, and retires it when the push service says 410', async () => {
      const [sender, recipient] = [uuidv7(), uuidv7()];
      const endpoint = `https://updates.push.services.mozilla.com/wpush/v2/${uuidv7()}`;
      await devices.register(
        {
          userId: recipient,
          token: webPushDeviceKey(endpoint),
          provider: 'webpush',
          platform: 'web',
          appVersion: null,
          webPush: { endpoint, p256dh: 'k', auth: 'a', userAgent: 'test' },
          now: new Date(),
        },
        10,
      );
      sentWeb.length = 0;
      deadTokens.add(endpoint);

      const response = await handler({ Records: [record(pushEvent(sender, [recipient]))] });

      expect(response.batchItemFailures).toEqual([]);
      expect(sentWeb).toEqual([endpoint]);
      expect(await devices.activeForUsers([recipient])).toEqual({ ok: true, value: [] });
    });

    it('retires a device FCM reports dead, in the database', async () => {
      const [sender, recipient] = [uuidv7(), uuidv7()];
      const token = await device(recipient);
      deadTokens.add(token);

      const response = await handler({ Records: [record(pushEvent(sender, [recipient]))] });

      expect(response.batchItemFailures).toEqual([]);
      expect(await devices.activeForUsers([recipient])).toEqual({ ok: true, value: [] });
    });
  });
});
