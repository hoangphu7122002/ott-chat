import { err, ok, appError, ErrorCode } from '@ott/kernel';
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

describe('moderateMessage — act, then mark', () => {
  it('retries the retraction on a redelivery when the first attempt failed', async () => {
    // The regression this file exists to hold shut. The consumer used to mark
    // the event processed *before* retracting: a failed retraction was
    // reported as a batch item failure, SQS redelivered it, the redelivery
    // found the event already marked and returned success, and the message was
    // deleted from the queue. The violating message stayed up, and nothing
    // reached the DLQ for anyone to notice.
    const processedEvents = new FakeProcessedEventsRepository();
    const retraction = new FakeRetractionClient();
    const input = {
      eventId: 'event-1',
      conversationId: 'conv-1',
      messageId: 'msg-1',
      senderId: 'user-1',
      text: 'you idiot',
    };

    retraction.setResult(err(appError(ErrorCode.Internal, 'chat responded 503')));
    const first = await moderateMessage({ processedEvents, retraction }, input);
    expect(first.ok).toBe(false);

    retraction.setResult(ok(undefined));
    const second = await moderateMessage({ processedEvents, retraction }, input);

    expect(second.ok).toBe(true);
    expect(retraction.calls).toHaveLength(2);
  });

  it('treats a message that is already gone as done rather than retrying to the DLQ', async () => {
    const processedEvents = new FakeProcessedEventsRepository();
    const retraction = new FakeRetractionClient();
    retraction.setResult(err(appError(ErrorCode.NotFound, 'message not found')));

    const result = await moderateMessage(
      { processedEvents, retraction },
      {
        eventId: 'event-2',
        conversationId: 'conv-1',
        messageId: 'msg-gone',
        senderId: 'user-1',
        text: 'you idiot',
      },
    );

    // The outcome this consumer wanted — that message not being readable —
    // already holds. Retrying would spend all four deliveries and park the
    // record in the DLQ for a human to look at and find nothing wrong.
    expect(result.ok).toBe(true);
    expect(await processedEvents.hasProcessed('event-2', 'moderation')).toEqual({
      ok: true,
      value: true,
    });
  });
});
