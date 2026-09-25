import { err, appError, ErrorCode } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { moderateMessage, HANDLER_NAME } from '@moderation/application/moderate-message.js';
import { FakeProcessedEventsRepository, FakeRetractionClient } from '@moderation/tests/unit/fakes.js';

const baseInput = {
  eventId: 'evt-1',
  conversationId: 'conv-1',
  messageId: 'msg-1',
  senderId: 'user-1',
  text: 'let us meet at noon',
};

describe('moderateMessage', () => {
  it('does nothing when the text has no banned term', async () => {
    const processedEvents = new FakeProcessedEventsRepository();
    const retraction = new FakeRetractionClient();

    const result = await moderateMessage({ processedEvents, retraction }, baseInput);

    expect(result.ok).toBe(true);
    expect(retraction.calls).toHaveLength(0);
  });

  it('retracts the message and states why, when a banned term is found', async () => {
    const processedEvents = new FakeProcessedEventsRepository();
    const retraction = new FakeRetractionClient();

    const result = await moderateMessage(
      { processedEvents, retraction },
      { ...baseInput, text: 'you are an idiot' },
    );

    expect(result.ok).toBe(true);
    expect(retraction.calls).toEqual([
      { conversationId: 'conv-1', messageId: 'msg-1', reason: expect.stringContaining('idiot') as unknown },
    ]);
  });

  it('marks the event processed before acting, keyed to this handler', async () => {
    const processedEvents = new FakeProcessedEventsRepository();
    const retraction = new FakeRetractionClient();

    await moderateMessage({ processedEvents, retraction }, { ...baseInput, text: 'you are an idiot' });

    const secondTime = await processedEvents.markProcessed(baseInput.eventId, HANDLER_NAME);
    expect(secondTime).toEqual({ ok: true, value: false });
  });

  it('does not re-act on a redelivery of the same event', async () => {
    const processedEvents = new FakeProcessedEventsRepository();
    const retraction = new FakeRetractionClient();
    const input = { ...baseInput, text: 'you are an idiot' };

    await moderateMessage({ processedEvents, retraction }, input);
    await moderateMessage({ processedEvents, retraction }, input);

    expect(retraction.calls).toHaveLength(1);
  });

  it('surfaces a failed retraction as an error, for batchItemFailures to pick up', async () => {
    const processedEvents = new FakeProcessedEventsRepository();
    const retraction = new FakeRetractionClient();
    retraction.setResult(err(appError(ErrorCode.Internal, 'chat unreachable')));

    const result = await moderateMessage(
      { processedEvents, retraction },
      { ...baseInput, text: 'you are an idiot' },
    );

    expect(result).toEqual({ ok: false, error: appError(ErrorCode.Internal, 'chat unreachable') });
  });
});
