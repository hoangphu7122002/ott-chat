import { describe, expect, it } from 'vitest';
import { ok } from '@ott/kernel';
import { syncSince } from '@chat/application/sync-since.js';
import type { SyncReader } from '@chat/application/ports.js';
import type { Message } from '@chat/domain/message.js';

const NOW = new Date('2026-01-01T00:00:00Z');

const message = (seq: number): Message => ({
  id: `msg-${seq}`,
  conversationId: 'convo-1',
  senderId: 'owner-1',
  kind: { value: 'text' },
  body: `message ${seq}`,
  clientMsgId: `client-${seq}`,
  seq,
  createdAt: NOW,
  deletedAt: null,
  retractedAt: null,
  retractedBy: null,
  retractedReason: null,
});

/** A reader over a fixed list: what the adapter's WHERE/ORDER/LIMIT does, and nothing else. */
const readerOver = (all: Message[]): SyncReader => ({
  messagesSince: async (_userId, since, limit) =>
    ok(
      all
        .filter((m) => m.seq > since)
        .slice(0, limit)
        .map((message) => ({ message, syncSeq: message.seq })),
    ),
});

describe('syncSince (FR-9.3)', () => {
  it('returns what came after since, and the cursor to continue from', async () => {
    const result = await syncSince(
      { sync: readerOver([message(3), message(5), message(9)]) },
      { userId: 'u', since: 3, limit: 10 },
    );
    expect(result.ok && result.value.items.map((m) => m.seq)).toEqual([5, 9]);
    expect(result.ok && result.value.nextSince).toBe(9);
    expect(result.ok && result.value.hasMore).toBe(false);
  });

  it('pages: hasMore when more than limit remain, and the next call picks up after the last one', async () => {
    const sync = readerOver([message(1), message(2), message(3)]);
    const first = await syncSince({ sync }, { userId: 'u', since: 0, limit: 2 });
    expect(first.ok && first.value.hasMore).toBe(true);
    expect(first.ok && first.value.nextSince).toBe(2);

    const second = await syncSince({ sync }, { userId: 'u', since: 2, limit: 2 });
    expect(second.ok && second.value.items.map((m) => m.seq)).toEqual([3]);
    expect(second.ok && second.value.hasMore).toBe(false);
  });

  it('an empty delta keeps the cursor where it was', async () => {
    const result = await syncSince({ sync: readerOver([]) }, { userId: 'u', since: 42, limit: 10 });
    expect(result.ok && result.value.nextSince).toBe(42);
  });

  it.each([
    [-1, 10],
    [1.5, 10],
    [0, 0],
    [0, 501],
  ])('rejects since=%s limit=%s', async (since, limit) => {
    const result = await syncSince({ sync: readerOver([]) }, { userId: 'u', since, limit });
    expect(result.ok).toBe(false);
  });

  it('the cursor follows syncSeq, so a changed older message moves it past every seq (FR-9.3)', async () => {
    const sync: SyncReader = {
      messagesSince: async () => ok([{ message: message(2), syncSeq: 50 }]),
    };
    const result = await syncSince({ sync }, { userId: 'u', since: 10, limit: 10 });
    expect(result.ok && result.value.items.map((m) => m.seq)).toEqual([2]);
    expect(result.ok && result.value.nextSince).toBe(50);
  });
});
