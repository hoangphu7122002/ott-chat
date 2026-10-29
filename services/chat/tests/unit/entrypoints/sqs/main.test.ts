import { describe, expect, it } from 'vitest';
import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import { createHandler } from '@chat/entrypoints/sqs/main.js';
import type { DirectoryEvent, DirectoryWriter } from '@chat/application/ports.js';

class FakeDirectory implements DirectoryWriter {
  readonly applied: DirectoryEvent[] = [];
  constructor(private readonly outcome: Result<'applied' | 'stale', AppError> = ok('applied')) {}
  apply(event: DirectoryEvent): Promise<Result<'applied' | 'stale', AppError>> {
    this.applied.push(event);
    return Promise.resolve(this.outcome);
  }
}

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
    const response = await createHandler({ directory })({ Records: [{ messageId: 'm1', body: block }] });

    expect(response).toEqual({ batchItemFailures: [] });
    expect(directory.applied).toHaveLength(1);
    expect(directory.applied[0]?.type).toBe('BlockChanged');
  });

  it('an unknown type is acknowledged, never reaches the writer', async () => {
    const directory = new FakeDirectory();
    const body = JSON.stringify({ type: 'MessageSent', eventId: 'x' });

    const response = await createHandler({ directory })({ Records: [{ messageId: 'm1', body }] });

    expect(response).toEqual({ batchItemFailures: [] });
    expect(directory.applied).toEqual([]);
  });

  it('a malformed directory event or bad JSON fails only that record', async () => {
    const directory = new FakeDirectory();
    const bad = JSON.stringify({ type: 'BlockChanged', eventId: 'e', occurredAt: 'x' });

    const response = await createHandler({ directory })({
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
    const response = await createHandler({ directory })({ Records: [{ messageId: 'm1', body: block }] });
    expect(response).toEqual({ batchItemFailures: [] });
  });

  it('a writer error fails the record so SQS redelivers it', async () => {
    const directory = new FakeDirectory(err(appError(ErrorCode.Internal, 'db down')));
    const response = await createHandler({ directory })({ Records: [{ messageId: 'm1', body: block }] });
    expect(response).toEqual({ batchItemFailures: [{ itemIdentifier: 'm1' }] });
  });
});
