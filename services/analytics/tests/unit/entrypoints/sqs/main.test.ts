import { describe, expect, it } from 'vitest';
import { createHandler, type SqsEvent, type SqsRecord } from '@analytics/entrypoints/sqs/main.js';
import { FakeAnalyticsRepository, FakeProcessedEvents } from '@analytics/tests/unit/fakes.js';

const messageSentBody = JSON.stringify({
  eventId: 'evt-1',
  occurredAt: '2026-09-25T10:00:00.000Z',
  type: 'MessageSent',
  messageId: 'msg-1',
  conversationId: 'conv-1',
  senderId: 'user-1',
  kind: 'text',
  preview: 'hi',
});

const record = (overrides: Partial<SqsRecord> = {}): SqsRecord => ({
  messageId: 'm-1',
  body: messageSentBody,
  ...overrides,
});

const buildDeps = () => ({
  processedEvents: new FakeProcessedEvents(),
  analytics: new FakeAnalyticsRepository(),
});

describe('the analytics sqs handler', () => {
  it('processes a well-formed record and reports no failures', async () => {
    const handler = createHandler(buildDeps());
    const event: SqsEvent = { Records: [record()] };

    const result = await handler(event);

    expect(result).toEqual({ batchItemFailures: [] });
  });

  it('AGENTS rule 9 — a poisoned record fails alone; the rest of the batch still succeeds', async () => {
    const deps = buildDeps();
    const handler = createHandler(deps);
    const poisoned = record({ messageId: 'm-poison', body: 'not json' });
    const good = record({
      messageId: 'm-good',
      body: JSON.stringify({
        eventId: 'evt-2',
        occurredAt: '2026-09-25T10:00:00.000Z',
        type: 'MessageSent',
        messageId: 'msg-2',
        conversationId: 'conv-1',
        senderId: 'user-2',
        kind: 'text',
        preview: 'hi',
      }),
    });

    const result = await handler({ Records: [poisoned, good] });

    expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: 'm-poison' }] });
    expect(deps.analytics.userActivity.get('2026-09-25:user-2')).toBeDefined();
  });

  it('reports a record whose body fails ChatEvent validation as a failure, not a thrown error', async () => {
    const handler = createHandler(buildDeps());
    const malformed = record({ messageId: 'm-bad-shape', body: JSON.stringify({ type: 'MessageSent' }) });

    const result = await handler({ Records: [malformed] });

    expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: 'm-bad-shape' }] });
  });

  it('FR-6.7 — replaying the same record through the handler does not change the total', async () => {
    const deps = buildDeps();
    const handler = createHandler(deps);
    const event: SqsEvent = { Records: [record()] };

    await handler(event);
    const totalAfterFirst = deps.analytics.userActivity.get('2026-09-25:user-1');
    await handler(event);
    const totalAfterReplay = deps.analytics.userActivity.get('2026-09-25:user-1');

    expect(totalAfterReplay).toEqual(totalAfterFirst);
  });
});
