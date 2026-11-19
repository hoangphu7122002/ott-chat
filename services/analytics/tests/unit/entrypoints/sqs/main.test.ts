import { describe, expect, it } from 'vitest';
import { LAST_DELIVERY_ATTEMPT } from '@identity/contract/events/account-deletion-step-reported.js';
import { createHandler, type SqsEvent, type SqsRecord } from '@analytics/entrypoints/sqs/main.js';
import { fixedClock } from '@ott/kernel';
import { FakeAccountErasure, RecordingStepReporter } from '@analytics/tests/unit/erasure-fakes.js';
import { FakeAnalyticsWriter, FakeDirectoryWriter } from '@analytics/tests/unit/fakes.js';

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
  analytics: new FakeAnalyticsWriter(),
  directory: new FakeDirectoryWriter(),
  deletion: {
    erasure: new FakeAccountErasure(),
    reporter: new RecordingStepReporter(),
    clock: fixedClock(new Date('2026-09-25T10:00:00.000Z')),
  },
});

describe('the analytics sqs handler — account deletion (D-147)', () => {
  const accountDeleted = JSON.stringify({
    type: 'AccountDeleted',
    eventId: 'e9',
    occurredAt: '2026-09-25T10:00:00.000Z',
    userId: 'gone',
  });

  it('AccountDeleted erases the user and reports the analytics step', async () => {
    const deps = buildDeps();

    const result = await createHandler(deps)({ Records: [record({ body: accountDeleted })] });

    expect(result).toEqual({ batchItemFailures: [] });
    expect(deps.deletion.erasure.erased.map((e) => e.userId)).toEqual(['gone']);
    expect(deps.deletion.reporter.reports).toEqual([
      expect.objectContaining({ step: 'analytics', outcome: 'done', userId: 'gone' }),
    ]);
  });

  it('a failing erasure fails the record; the last attempt is read from SQS and reported', async () => {
    const deps = buildDeps();
    deps.deletion.erasure.failWith = { code: 'INTERNAL', message: 'db down' };

    const result = await createHandler(deps)({
      Records: [
        record({
          body: accountDeleted,
          attributes: { ApproximateReceiveCount: String(LAST_DELIVERY_ATTEMPT) },
        }),
      ],
    });

    expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: 'm-1' }] });
    expect(deps.deletion.reporter.reports).toEqual([expect.objectContaining({ outcome: 'failed' })]);
  });

  it('an AccountDeleted without a userId fails only that record', async () => {
    const body = JSON.stringify({ type: 'AccountDeleted', eventId: 'e', occurredAt: 'x' });

    const result = await createHandler(buildDeps())({ Records: [record({ body })] });

    expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: 'm-1' }] });
  });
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

  describe('directory events', () => {
    const profileBody = (occurredAt: string) =>
      JSON.stringify({
        eventId: `evt-${occurredAt}`,
        occurredAt,
        type: 'ProfileChanged',
        userId: 'user-9',
        email: 'u@example.test',
        displayName: 'U',
        avatarUrl: null,
        createdAt: '2026-09-01T00:00:00.000Z',
        deletedAt: null,
      });

    it('routes a directory event to the directory writer, not the rollup writer', async () => {
      const deps = buildDeps();
      const result = await createHandler(deps)({
        Records: [record({ body: profileBody('2026-09-25T10:00:00.000Z') })],
      });

      expect(result).toEqual({ batchItemFailures: [] });
      expect(deps.directory.applied).toHaveLength(1);
      expect(deps.analytics.userActivity.size).toBe(0);
    });

    it('a stale outcome is acknowledged, not a batch item failure', async () => {
      const deps = buildDeps();
      const handler = createHandler(deps);
      await handler({
        Records: [record({ messageId: 'new', body: profileBody('2026-09-25T10:00:00.000Z') })],
      });

      const result = await handler({
        Records: [record({ messageId: 'old', body: profileBody('2026-09-24T10:00:00.000Z') })],
      });

      expect(result).toEqual({ batchItemFailures: [] });
      expect(deps.directory.applied).toHaveLength(1);
    });

    it('a directory writer failure is a batch item failure', async () => {
      const deps = buildDeps();
      deps.directory.error = { code: 'UNAVAILABLE', message: 'db down' } as never;
      const result = await createHandler(deps)({
        Records: [record({ messageId: 'm-dir', body: profileBody('2026-09-25T10:00:00.000Z') })],
      });
      expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: 'm-dir' }] });
    });

    it('a malformed directory event fails alone', async () => {
      const result = await createHandler(buildDeps())({
        Records: [
          record({
            messageId: 'm-bad',
            body: JSON.stringify({ type: 'AdminChanged', eventId: 'e', occurredAt: 'x' }),
          }),
        ],
      });
      expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: 'm-bad' }] });
    });
  });
});
