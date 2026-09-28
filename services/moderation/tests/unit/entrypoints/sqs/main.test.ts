import { describe, expect, it } from 'vitest';
import { createHandler, type SqsEvent } from '@moderation/entrypoints/sqs/main.js';
import { FakeProcessedEventsRepository, FakeRetractionClient } from '@moderation/tests/unit/fakes.js';

function record(overrides: { messageId?: string; body?: string } = {}) {
  return {
    messageId: overrides.messageId ?? 'sqs-msg-1',
    body:
      overrides.body ??
      JSON.stringify({
        eventId: 'evt-1',
        occurredAt: '2026-09-25T00:00:00.000Z',
        type: 'MessageSent',
        messageId: 'msg-1',
        conversationId: 'conv-1',
        senderId: 'user-1',
        kind: 'text',
        preview: 'hello there',
      }),
  };
}

describe('moderation sqs handler', () => {
  it('processes a clean MessageSent event with no failures and no retraction', async () => {
    const retraction = new FakeRetractionClient();
    const handler = createHandler({ processedEvents: new FakeProcessedEventsRepository(), retraction });

    const result = await handler({ Records: [record()] });

    expect(result).toEqual({ batchItemFailures: [] });
    expect(retraction.calls).toHaveLength(0);
  });

  it('retracts a message whose preview contains a banned term', async () => {
    const retraction = new FakeRetractionClient();
    const handler = createHandler({ processedEvents: new FakeProcessedEventsRepository(), retraction });

    const result = await handler({
      Records: [
        record({
          body: JSON.stringify({
            eventId: 'evt-2',
            occurredAt: '2026-09-25T00:00:00.000Z',
            type: 'MessageSent',
            messageId: 'msg-2',
            conversationId: 'conv-1',
            senderId: 'user-1',
            kind: 'text',
            preview: 'you are an idiot',
          }),
        }),
      ],
    });

    expect(result).toEqual({ batchItemFailures: [] });
    expect(retraction.calls).toEqual([
      { conversationId: 'conv-1', messageId: 'msg-2', reason: expect.stringContaining('idiot') as unknown },
    ]);
  });

  it('ignores an event this consumer does not act on (ReactionAdded)', async () => {
    const retraction = new FakeRetractionClient();
    const handler = createHandler({ processedEvents: new FakeProcessedEventsRepository(), retraction });

    const result = await handler({
      Records: [
        record({
          body: JSON.stringify({
            eventId: 'evt-3',
            occurredAt: '2026-09-25T00:00:00.000Z',
            type: 'ReactionAdded',
          }),
        }),
      ],
    });

    expect(result).toEqual({ batchItemFailures: [] });
    expect(retraction.calls).toHaveLength(0);
  });

  it('reports an unparseable record as a batch item failure, without touching the others', async () => {
    const retraction = new FakeRetractionClient();
    const handler = createHandler({ processedEvents: new FakeProcessedEventsRepository(), retraction });

    const result = await handler({
      Records: [record({ messageId: 'bad', body: 'not json' }), record({ messageId: 'good' })],
    });

    expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: 'bad' }] });
  });

  it('reports a well-formed-but-incomplete MessageSent record as a failure, and does not throw', async () => {
    const retraction = new FakeRetractionClient();
    const handler = createHandler({ processedEvents: new FakeProcessedEventsRepository(), retraction });

    // Valid JSON, narrows to `type: 'MessageSent'`, but missing `preview` —
    // the field `findBannedTerm` would otherwise call `.toLowerCase()` on.
    const result = await handler({
      Records: [
        record({
          messageId: 'incomplete',
          body: JSON.stringify({
            eventId: 'evt-6',
            occurredAt: '2026-09-25T00:00:00.000Z',
            type: 'MessageSent',
            messageId: 'msg-6',
            conversationId: 'conv-1',
            senderId: 'user-1',
            kind: 'text',
            // preview intentionally omitted
          }),
        }),
        record({ messageId: 'good' }),
      ],
    });

    expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: 'incomplete' }] });
    expect(retraction.calls).toHaveLength(0);
  });

  it('reports a failed retraction as a batch item failure, keyed by the sqs messageId', async () => {
    const retraction = new FakeRetractionClient();
    retraction.setResult({ ok: false, error: { code: 'INTERNAL', message: 'chat unreachable' } });
    const handler = createHandler({ processedEvents: new FakeProcessedEventsRepository(), retraction });

    const result = await handler({
      Records: [
        record({
          messageId: 'sqs-1',
          body: JSON.stringify({
            eventId: 'evt-4',
            occurredAt: '2026-09-25T00:00:00.000Z',
            type: 'MessageSent',
            messageId: 'msg-4',
            conversationId: 'conv-1',
            senderId: 'user-1',
            kind: 'text',
            preview: 'you are an idiot',
          }),
        }),
      ],
    });

    expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: 'sqs-1' }] });
  });

  it('keeps processing the rest of the batch when one record fails', async () => {
    const retraction = new FakeRetractionClient();
    const handler = createHandler({ processedEvents: new FakeProcessedEventsRepository(), retraction });

    const result = await handler({
      Records: [
        record({ messageId: 'bad', body: 'not json' }),
        record({
          messageId: 'good',
          body: JSON.stringify({
            eventId: 'evt-5',
            occurredAt: '2026-09-25T00:00:00.000Z',
            type: 'MessageSent',
            messageId: 'msg-5',
            conversationId: 'conv-1',
            senderId: 'user-1',
            kind: 'text',
            preview: 'you are an idiot',
          }),
        }),
      ],
    });

    expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: 'bad' }] });
    expect(retraction.calls).toHaveLength(1);
  });
  it('D-121 — ignores a system message explicitly: never scanned, never retracted, never failed', async () => {
    const retraction = new FakeRetractionClient();
    const processedEvents = new FakeProcessedEventsRepository();
    const handler = createHandler({ processedEvents, retraction });

    const result = await handler({
      Records: [
        record({
          body: JSON.stringify({
            eventId: 'evt-sys',
            occurredAt: '2026-09-25T00:00:00.000Z',
            type: 'MessageSent',
            messageId: 'msg-sys',
            conversationId: 'conv-1',
            senderId: 'user-1',
            kind: 'system',
            // A system preview is always '', but even a banned term here must
            // not be acted on: the filter is the kind, not the text.
            preview: 'you are an idiot',
          }),
        }),
      ],
    });

    expect(result).toEqual({ batchItemFailures: [] });
    expect(retraction.calls).toHaveLength(0);
    const seen = await processedEvents.hasProcessed('evt-sys', 'moderation');
    expect(seen).toEqual({ ok: true, value: false });
  });
});

// Type-only check that the exported SqsEvent shape is what the test above builds.
const _typeCheck: SqsEvent = { Records: [{ messageId: 'x', body: '{}' }] };
void _typeCheck;
