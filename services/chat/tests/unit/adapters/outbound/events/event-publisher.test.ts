import { describe, expect, it, vi } from 'vitest';
import type { SNSClient } from '@aws-sdk/client-sns';
import { appError, ErrorCode, err, ok } from '@ott/kernel';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import type { EventEnricher } from '@chat/application/ports.js';
import { createEventPublisher } from '@chat/adapters/outbound/events/event-publisher.js';

const SECRET_TEXT = 'my bank pin is 1234';

const draft: MessageSentEvent = {
  type: 'MessageSent',
  eventId: 'e1',
  occurredAt: '2026-11-19T10:00:00.000Z',
  messageId: 'm1',
  conversationId: 'c1',
  senderId: 'u1',
  kind: 'text',
  preview: SECRET_TEXT,
};

const passThrough: EventEnricher = async (event) => ok(event);

function client(send: ReturnType<typeof vi.fn>): SNSClient {
  return { send } as unknown as SNSClient;
}

describe('createEventPublisher — audit F2, a lost event leaves a trace', () => {
  it('logs the event type and ids when SNS rejects the publish, and still returns the err', async () => {
    const log = vi.fn();
    const publisher = createEventPublisher(
      client(vi.fn().mockRejectedValue(Object.assign(new Error('Rate exceeded'), { name: 'Throttling' }))),
      'arn:topic',
      passThrough,
      log,
    );

    const result = await publisher.publish(draft);

    expect(result.ok).toBe(false);
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0]?.[1]).toEqual({
      stage: 'sns',
      eventType: 'MessageSent',
      eventId: 'e1',
      conversationId: 'c1',
      error: 'publish: Rate exceeded',
      detail: { errorName: 'Throttling' },
    });
  });

  it('logs when enriching fails, and sends nothing to SNS', async () => {
    const log = vi.fn();
    const send = vi.fn();
    const failingEnrich: EventEnricher = async () => err(appError(ErrorCode.Unavailable, 'db down'));
    const publisher = createEventPublisher(client(send), 'arn:topic', failingEnrich, log);

    const result = await publisher.publish(draft);

    expect(result.ok).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(log.mock.calls[0]?.[1]).toMatchObject({ stage: 'enrich', eventId: 'e1', error: 'db down' });
  });

  it('logs nothing when the publish succeeds', async () => {
    const log = vi.fn();
    const publisher = createEventPublisher(
      client(vi.fn().mockResolvedValue({})),
      'arn:topic',
      passThrough,
      log,
    );

    const result = await publisher.publish(draft);

    expect(result).toEqual({ ok: true, value: undefined });
    expect(log).not.toHaveBeenCalled();
  });

  it('never puts the message content in the log', async () => {
    const log = vi.fn();
    const publisher = createEventPublisher(
      client(vi.fn().mockRejectedValue(new Error('boom'))),
      'arn:topic',
      passThrough,
      log,
    );

    await publisher.publish(draft);

    expect(JSON.stringify(log.mock.calls)).not.toContain(SECRET_TEXT);
  });
});
