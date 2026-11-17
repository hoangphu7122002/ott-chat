// Run: pnpm exec vitest run clients/web/src/modules/chat/model/staged-attachments.test.ts
import { describe, expect, it } from 'vitest';
import type { MediaDto } from '@chat/contract/api/message';
import type { StagedAttachment } from './staged-attachments';
import { canSendStaged, percentOf, readyAttachments, stagedReducer } from './staged-attachments';

const media: MediaDto = {
  key: 'uploads/u/a.png',
  contentType: 'image/png',
  sizeBytes: 10,
  filename: 'a.png',
};

function run(...actions: Parameters<typeof stagedReducer>[1][]): readonly StagedAttachment[] {
  return actions.reduce<readonly StagedAttachment[]>(stagedReducer, []);
}

describe('stagedReducer', () => {
  it('adds a chip uploading with no progress yet', () => {
    expect(run({ type: 'add', id: '1', fileName: 'a.png' })).toEqual([
      { id: '1', fileName: 'a.png', status: 'uploading', percent: null },
    ]);
  });

  it('follows progress and then becomes ready', () => {
    const list = run({ type: 'add', id: '1', fileName: 'a.png' }, { type: 'progress', id: '1', percent: 40 });
    expect(list[0]).toMatchObject({ status: 'uploading', percent: 40 });
    const done = stagedReducer(list, { type: 'ready', id: '1', media, kind: 'image' });
    expect(done[0]).toMatchObject({ status: 'ready', media, kind: 'image' });
  });

  it('turns a failed upload into an error chip', () => {
    const list = run(
      { type: 'add', id: '1', fileName: 'a.png' },
      { type: 'failed', id: '1', message: { key: 'attach.uploadFailed' } },
    );
    expect(list[0]).toMatchObject({ status: 'error' });
  });

  it('drops a late result for a chip that was removed', () => {
    const list = run(
      { type: 'add', id: '1', fileName: 'a.png' },
      { type: 'remove', id: '1' },
      { type: 'ready', id: '1', media, kind: 'image' },
      { type: 'progress', id: '1', percent: 90 },
    );
    expect(list).toEqual([]);
  });

  it('removes only the chip asked for, and clears all', () => {
    const two = run({ type: 'add', id: '1', fileName: 'a' }, { type: 'add', id: '2', fileName: 'b' });
    expect(stagedReducer(two, { type: 'remove', id: '1' }).map((i) => i.id)).toEqual(['2']);
    expect(stagedReducer(two, { type: 'clear' })).toEqual([]);
  });
});

describe('canSendStaged', () => {
  const uploading = run({ type: 'add', id: '1', fileName: 'a' });
  const ready = run(
    { type: 'add', id: '1', fileName: 'a' },
    { type: 'ready', id: '1', media, kind: 'image' },
  );
  const errored = run(
    { type: 'add', id: '1', fileName: 'a' },
    { type: 'failed', id: '1', message: { key: 'attach.uploadFailed' } },
  );

  it('needs text or a ready file', () => {
    expect(canSendStaged([], false)).toBe(false);
    expect(canSendStaged([], true)).toBe(true);
    expect(canSendStaged(ready, false)).toBe(true);
  });

  it('waits for uploads in flight, even with text', () => {
    expect(canSendStaged(uploading, true)).toBe(false);
  });

  it('is not blocked by a failed chip', () => {
    expect(canSendStaged(errored, true)).toBe(true);
    expect(canSendStaged(errored, false)).toBe(false);
  });

  it('lists only the ready ones to send', () => {
    expect(readyAttachments([...ready, ...errored.map((e) => ({ ...e, id: '2' }))])).toHaveLength(1);
  });
});

describe('percentOf', () => {
  it('rounds and clamps', () => {
    expect(percentOf(1, 3)).toBe(33);
    expect(percentOf(5, 0)).toBe(100);
    expect(percentOf(0, 0)).toBe(0);
    expect(percentOf(12, 10)).toBe(100);
  });
});
