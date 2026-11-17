import { describe, expect, it } from 'vitest';
import { createSendQueue } from './send-queue';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('createSendQueue', () => {
  it('FR-3.3: a send does not start until the one before it in the same conversation has finished', async () => {
    const queue = createSendQueue();
    const started: number[] = [];
    const gates = [deferred(), deferred(), deferred()];

    const runs = gates.map((gate, i) =>
      queue.enqueue('c1', async () => {
        started.push(i);
        await gate.promise;
      }),
    );

    await Promise.resolve();
    expect(started).toEqual([0]);

    gates[0]!.resolve();
    await runs[0];
    await Promise.resolve();
    expect(started).toEqual([0, 1]);

    gates[1]!.resolve();
    gates[2]!.resolve();
    await Promise.all(runs);
    expect(started).toEqual([0, 1, 2]);
  });

  it('a slow first send cannot be overtaken by a fast second one', async () => {
    const queue = createSendQueue();
    const finished: string[] = [];
    const slow = deferred();

    const first = queue.enqueue('c1', async () => {
      await slow.promise;
      finished.push('first');
    });
    const second = queue.enqueue('c1', async () => {
      finished.push('second');
    });

    slow.resolve();
    await Promise.all([first, second]);
    expect(finished).toEqual(['first', 'second']);
  });

  it('a failed send does not block the ones behind it', async () => {
    const queue = createSendQueue();
    const failing = queue.enqueue('c1', () => Promise.reject(new Error('boom')));
    const next = queue.enqueue('c1', async () => 'ok');

    await expect(failing).rejects.toThrow('boom');
    await expect(next).resolves.toBe('ok');
  });

  it('different conversations do not wait for each other', async () => {
    const queue = createSendQueue();
    const blocked = deferred();
    const started: string[] = [];

    const a = queue.enqueue('a', async () => {
      started.push('a');
      await blocked.promise;
    });
    const b = queue.enqueue('b', async () => {
      started.push('b');
    });

    await b;
    expect(started).toEqual(['a', 'b']);
    blocked.resolve();
    await a;
  });
});
