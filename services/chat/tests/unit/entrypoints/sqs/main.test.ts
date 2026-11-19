import { describe, expect, it } from 'vitest';
import { LAST_DELIVERY_ATTEMPT } from '@identity/contract/events/account-deletion-step-reported.js';
import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import { createHandler } from '@chat/entrypoints/sqs/main.js';
import type { DirectoryEvent, DirectoryWriter } from '@chat/application/ports.js';
import { FakeAccountErasureStore, RecordingStepReporter } from '@chat/tests/unit/erasure-fakes.js';
import {
  FakeConnectionRepository,
  FakeConversationRepository,
  FakeMembershipRepository,
  groupChangePorts,
} from '@chat/tests/unit/fakes.js';

class FakeDirectory implements DirectoryWriter {
  readonly applied: DirectoryEvent[] = [];
  constructor(private readonly outcome: Result<'applied' | 'stale', AppError> = ok('applied')) {}
  apply(event: DirectoryEvent): Promise<Result<'applied' | 'stale', AppError>> {
    this.applied.push(event);
    return Promise.resolve(this.outcome);
  }
}

const consumer = (directory: DirectoryWriter, reporter = new RecordingStepReporter()) => {
  const conversations = new FakeConversationRepository();
  const memberships = new FakeMembershipRepository();
  return {
    directory,
    deletion: {
      ...groupChangePorts({ conversations, memberships }),
      erasure: new FakeAccountErasureStore(conversations, memberships, []),
      connections: new FakeConnectionRepository(),
      reporter,
    },
  };
};

const accountDeleted = JSON.stringify({
  type: 'AccountDeleted',
  eventId: 'e9',
  occurredAt: '2026-10-01T00:00:00.000Z',
  userId: 'gone',
});

const block = JSON.stringify({
  type: 'BlockChanged',
  eventId: 'e1',
  occurredAt: '2026-10-01T00:00:00.000Z',
  blockerId: 'u1',
  blockedId: 'u2',
  deletedAt: null,
});

describe('chat SQS handler (D-129)', () => {
  it('routes a directory event to the writer and reports no failure', async () => {
    const directory = new FakeDirectory();
    const response = await createHandler(consumer(directory))({
      Records: [{ messageId: 'm1', body: block }],
    });

    expect(response).toEqual({ batchItemFailures: [] });
    expect(directory.applied).toHaveLength(1);
    expect(directory.applied[0]?.type).toBe('BlockChanged');
  });

  it('an unknown type is acknowledged, never reaches the writer', async () => {
    const directory = new FakeDirectory();
    const body = JSON.stringify({ type: 'MessageSent', eventId: 'x' });

    const response = await createHandler(consumer(directory))({ Records: [{ messageId: 'm1', body }] });

    expect(response).toEqual({ batchItemFailures: [] });
    expect(directory.applied).toEqual([]);
  });

  it('a malformed directory event or bad JSON fails only that record', async () => {
    const directory = new FakeDirectory();
    const bad = JSON.stringify({ type: 'BlockChanged', eventId: 'e', occurredAt: 'x' });

    const response = await createHandler(consumer(directory))({
      Records: [
        { messageId: 'good', body: block },
        { messageId: 'malformed', body: bad },
        { messageId: 'json', body: '{nope' },
      ],
    });

    expect(response).toEqual({
      batchItemFailures: [{ itemIdentifier: 'malformed' }, { itemIdentifier: 'json' }],
    });
    expect(directory.applied).toHaveLength(1);
  });

  it('a stale snapshot is not a failure', async () => {
    const directory = new FakeDirectory(ok('stale'));
    const response = await createHandler(consumer(directory))({
      Records: [{ messageId: 'm1', body: block }],
    });
    expect(response).toEqual({ batchItemFailures: [] });
  });

  it('D-147 — AccountDeleted runs the erasure and reports the chat step, not touching the directory', async () => {
    const directory = new FakeDirectory();
    const reporter = new RecordingStepReporter();

    const response = await createHandler(consumer(directory, reporter))({
      Records: [{ messageId: 'm1', body: accountDeleted }],
    });

    expect(response).toEqual({ batchItemFailures: [] });
    expect(directory.applied).toEqual([]);
    expect(reporter.reports).toEqual([
      expect.objectContaining({ step: 'chat', outcome: 'done', userId: 'gone' }),
    ]);
  });

  it('D-147 — a failing report fails the record; the last delivery attempt is read from SQS', async () => {
    const reporter = new RecordingStepReporter();
    reporter.failWith = appError(ErrorCode.Internal, 'sns down');

    const response = await createHandler(consumer(new FakeDirectory(), reporter))({
      Records: [
        {
          messageId: 'm1',
          body: accountDeleted,
          attributes: { ApproximateReceiveCount: String(LAST_DELIVERY_ATTEMPT) },
        },
      ],
    });

    expect(response).toEqual({ batchItemFailures: [{ itemIdentifier: 'm1' }] });
  });

  it('D-147 — an AccountDeleted without a userId fails only that record', async () => {
    const body = JSON.stringify({ type: 'AccountDeleted', eventId: 'e', occurredAt: 'x' });

    const response = await createHandler(consumer(new FakeDirectory()))({
      Records: [{ messageId: 'm1', body }],
    });

    expect(response).toEqual({ batchItemFailures: [{ itemIdentifier: 'm1' }] });
  });

  it('a writer error fails the record so SQS redelivers it', async () => {
    const directory = new FakeDirectory(err(appError(ErrorCode.Internal, 'db down')));
    const response = await createHandler(consumer(directory))({
      Records: [{ messageId: 'm1', body: block }],
    });
    expect(response).toEqual({ batchItemFailures: [{ itemIdentifier: 'm1' }] });
  });
});
