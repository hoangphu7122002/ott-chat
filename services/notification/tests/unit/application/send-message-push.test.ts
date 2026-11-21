import { describe, expect, it } from 'vitest';
import { fixedClock } from '@ott/kernel';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import { PUSH_HANDLER_NAME } from '@notification/application/ports.js';
import { sendMessagePush } from '@notification/application/send-message-push.js';
import { FakeEventStore } from '@notification/tests/unit/fakes.js';
import { makePushPorts } from '@notification/tests/unit/push-fakes.js';

const event: MessageSentEvent = {
  type: 'MessageSent',
  eventId: 'e1',
  occurredAt: '2026-11-21T10:00:00.000Z',
  messageId: 'm1',
  conversationId: 'c1',
  senderId: 'sender',
  kind: 'text',
  preview: 'hello there',
  memberIds: ['sender', 'r1', 'r2'],
  pushAudienceIds: ['r1', 'r2'],
  senderName: 'Ada',
};

function setup() {
  const events = new FakeEventStore();
  const ports = makePushPorts(events, fixedClock(new Date('2026-11-21T10:00:01.000Z')));
  ports.devices.seed('r1', 'r1-phone');
  ports.devices.seed('r1', 'r1-tablet');
  ports.devices.seed('r2', 'r2-phone');
  return { events, ports };
}

describe('sendMessagePush (FR-8.5, D-189)', () => {
  it('sends one notification per live device of every audience member, titled with the sender', async () => {
    const { ports } = setup();

    const result = await sendMessagePush(ports, event);

    expect(result.ok).toBe(true);
    expect(ports.sender.sent.map((s) => s.token).sort()).toEqual(['r1-phone', 'r1-tablet', 'r2-phone']);
    expect(ports.sender.sent[0]?.payload).toMatchObject({
      type: 'message',
      title: 'Ada',
      body: 'hello there',
      tag: 'c1',
      data: { type: 'message', conversationId: 'c1', messageId: 'm1' },
    });
  });

  it('sends nothing to a person with an open socket — they are looking at it', async () => {
    const { ports } = setup();
    ports.online.online.add('r1');

    await sendMessagePush(ports, event);

    expect(ports.sender.sent.map((s) => s.token)).toEqual(['r2-phone']);
  });

  it('never sends to the sender, even if the audience names them', async () => {
    const { ports } = setup();
    ports.devices.seed('sender', 'sender-phone');

    await sendMessagePush(ports, { ...event, pushAudienceIds: ['sender', 'r2'] });

    expect(ports.sender.sent.map((s) => s.token)).toEqual(['r2-phone']);
  });

  it('sends only to the audience chat named: a muted or blocked member is not in it, so gets nothing', async () => {
    const { ports } = setup();

    await sendMessagePush(ports, { ...event, pushAudienceIds: ['r2'] });

    expect(ports.sender.sent.map((s) => s.token)).toEqual(['r2-phone']);
  });

  it('sends nothing for an event with no audience (published before D-189), and does not claim it', async () => {
    const { ports, events } = setup();
    const legacy: MessageSentEvent = { ...event };
    delete (legacy as { pushAudienceIds?: unknown }).pushAudienceIds;

    const result = await sendMessagePush(ports, legacy);

    expect(result.ok).toBe(true);
    expect(ports.sender.sent).toHaveLength(0);
    expect(events.size).toBe(0);
  });

  it('sends nothing for a system message (D-121)', async () => {
    const { ports } = setup();

    await sendMessagePush(ports, { ...event, kind: 'system', preview: '' });

    expect(ports.sender.sent).toHaveLength(0);
  });

  it('is idempotent under (eventId, handler): a finished event is not sent twice', async () => {
    const { ports, events } = setup();
    await sendMessagePush(ports, event);
    expect(await events.has('e1', PUSH_HANDLER_NAME)).toEqual({ ok: true, value: true });
    ports.sender.sent.length = 0;

    const again = await sendMessagePush(ports, event);

    expect(again.ok).toBe(true);
    expect(ports.sender.sent).toHaveLength(0);
  });

  it('retires a device FCM says is gone, and the rest are still sent to', async () => {
    const { ports } = setup();
    ports.sender.outcomes.set('r1-phone', 'unregistered');

    const result = await sendMessagePush(ports, event);

    expect(result.ok).toBe(true);
    expect(ports.devices.live('r1')).toEqual(['r1-tablet']);
    expect(ports.sender.sent).toHaveLength(3);
  });

  it('fails the record on a transient error so SQS retries it, after trying every device, and does not claim', async () => {
    const { ports, events } = setup();
    ports.sender.outcomes.set('r1-phone', 'retry');

    const result = await sendMessagePush(ports, event);

    expect(result.ok).toBe(false);
    expect(ports.sender.sent).toHaveLength(3); // one bad token never stops the others
    expect(await events.has('e1', PUSH_HANDLER_NAME)).toEqual({ ok: true, value: false });
  });

  it('a retry after a transient error sends again and, once clean, claims', async () => {
    const { ports, events } = setup();
    ports.sender.outcomes.set('r1-phone', 'retry');
    await sendMessagePush(ports, event);
    ports.sender.outcomes.clear();

    const second = await sendMessagePush(ports, event);

    expect(second.ok).toBe(true);
    expect(await events.has('e1', PUSH_HANDLER_NAME)).toEqual({ ok: true, value: true });
  });

  it('treats a sender that throws as transient, not as a crash', async () => {
    const { ports } = setup();
    ports.sender.throwFor.add('r2-phone');

    const result = await sendMessagePush(ports, event);

    expect(result.ok).toBe(false);
    expect(ports.sender.sent).toHaveLength(3);
  });

  it('does not retry a refusal or a missing configuration — a retry cannot fix them', async () => {
    const { ports, events } = setup();
    ports.sender.outcomes.set('r1-phone', 'rejected');
    ports.sender.outcomes.set('r2-phone', 'skipped');

    const result = await sendMessagePush(ports, event);

    expect(result.ok).toBe(true);
    expect(await events.has('e1', PUSH_HANDLER_NAME)).toEqual({ ok: true, value: true });
    expect(ports.devices.live('r1')).toContain('r1-phone'); // a refusal does not retire the device
  });

  it('fails the record when presence cannot be read, rather than guessing', async () => {
    const { ports } = setup();
    ports.online.fail = true;

    const result = await sendMessagePush(ports, event);

    expect(result.ok).toBe(false);
    expect(ports.sender.sent).toHaveLength(0);
  });

  it('fails the record when devices cannot be read', async () => {
    const { ports } = setup();
    ports.devices.failActiveRead = true;

    const result = await sendMessagePush(ports, event);

    expect(result.ok).toBe(false);
  });

  it('a person with no device costs nothing and is not a failure', async () => {
    const { ports } = setup();

    const result = await sendMessagePush(ports, { ...event, pushAudienceIds: ['nobody'] });

    expect(result.ok).toBe(true);
    expect(ports.sender.sent).toHaveLength(0);
  });

  describe('Web Push devices (FR-8.6, D-191)', () => {
    it('sends a web device through the web sender with the same payload, and an Android one through FCM', async () => {
      const { ports } = setup();
      ports.devices.seedWebPush('r1', 'r1-browser');

      const result = await sendMessagePush(ports, event);

      expect(result.ok).toBe(true);
      expect(ports.sender.sent.map((s) => s.token).sort()).toEqual(['r1-phone', 'r1-tablet', 'r2-phone']);
      expect(ports.webPush.sent).toHaveLength(1);
      expect(ports.webPush.sent[0]?.subscription.endpoint).toContain('r1-browser');
      expect(ports.webPush.sent[0]?.payload).toEqual(ports.sender.sent[0]?.payload);
    });

    it('applies the same rules: nothing to someone online, to the sender, or on a system message', async () => {
      const { ports } = setup();
      ports.devices.seedWebPush('r1', 'r1-browser');
      ports.devices.seedWebPush('sender', 'sender-browser');
      ports.online.online.add('r1');

      await sendMessagePush(ports, { ...event, pushAudienceIds: ['r1', 'sender'] });
      await sendMessagePush(ports, { ...event, eventId: 'e2', kind: 'system' });

      expect(ports.webPush.sent).toHaveLength(0);
    });

    it('retires a subscription the push service says is gone (404/410) and still finishes', async () => {
      const { ports, events } = setup();
      ports.devices.seedWebPush('r1', 'r1-browser');
      ports.webPush.outcomes.set(`https://fcm.googleapis.com/fcm/send/r1-browser`, 'unregistered');

      const result = await sendMessagePush(ports, event);

      expect(result.ok).toBe(true);
      expect(ports.devices.live('r1')).not.toContain('r1-browser');
      expect(await events.has('e1', PUSH_HANDLER_NAME)).toEqual({ ok: true, value: true });
    });

    it('fails the record on 429/5xx so SQS retries, and withholds the claim', async () => {
      const { ports, events } = setup();
      ports.devices.seedWebPush('r1', 'r1-browser');
      ports.webPush.outcomes.set(`https://fcm.googleapis.com/fcm/send/r1-browser`, 'retry');

      const result = await sendMessagePush(ports, event);

      expect(result.ok).toBe(false);
      expect(await events.has('e1', PUSH_HANDLER_NAME)).toEqual({ ok: true, value: false });
    });

    it('is idempotent per (event, handler): a finished event sends nothing to anybody again', async () => {
      const { ports } = setup();
      ports.devices.seedWebPush('r1', 'r1-browser');
      await sendMessagePush(ports, event);

      await sendMessagePush(ports, event);

      expect(ports.webPush.sent).toHaveLength(1);
    });

    it('treats a web row with no subscription data as dead and retires it', async () => {
      const { ports } = setup();
      ports.devices.seedWebPush('r1', 'broken');
      const row = ports.devices.rows.find((r) => r.token === 'broken');
      if (row !== undefined) row.webPush = null;

      await sendMessagePush(ports, event);

      expect(ports.devices.live('r1')).not.toContain('broken');
      expect(ports.webPush.sent.some((s) => s.subscription.endpoint.includes('broken'))).toBe(false);
    });
  });
});
