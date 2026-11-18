// Run: pnpm exec vitest run clients/web/src/modules/chat/model/unseen.test.ts
import { describe, expect, it } from 'vitest';
import type { ChatMessage } from './types';
import { advanceSeen, countUnseen, firstUnseenSeq } from './unseen';

const ME = 'me';
const THEM = 'them';

function sent(seq: number, senderId = THEM, extra: Record<string, unknown> = {}): ChatMessage {
  return {
    status: 'sent',
    id: `m${seq}`,
    clientMsgId: `c${seq}`,
    conversationId: 'conv',
    senderId,
    seq,
    kind: 'text',
    body: `msg ${seq}`,
    createdAt: '2026-01-01T10:00:00.000Z',
    ...extra,
  } as ChatMessage;
}

describe('countUnseen', () => {
  it('counts other people’s messages after the water mark', () => {
    expect(countUnseen([sent(1), sent(2), sent(3), sent(4)], 2, ME)).toBe(2);
  });

  it('is 0 before the thread has opened', () => {
    expect(countUnseen([sent(1), sent(2)], null, ME)).toBe(0);
  });

  it('does not count my own messages, system lines or retractions', () => {
    const list = [
      sent(3, ME),
      sent(4, THEM, { kind: 'system' }),
      sent(5, THEM, { retractedAt: '2026-01-01T10:05:00.000Z' }),
      sent(6),
    ];
    expect(countUnseen(list, 2, ME)).toBe(1);
  });

  it('does not count a message still sending', () => {
    const sending: ChatMessage = {
      status: 'sending',
      clientMsgId: 'x',
      conversationId: 'conv',
      senderId: THEM,
      kind: 'text',
      body: 'hi',
      createdAt: '2026-01-01T10:00:00.000Z',
    };
    expect(countUnseen([sending], 0, ME)).toBe(0);
  });
});

describe('firstUnseenSeq', () => {
  it('is the lowest unseen seq, wherever it sits in the list', () => {
    expect(firstUnseenSeq([sent(5), sent(3), sent(4)], 2, ME)).toBe(3);
  });

  it('is null when everything has been seen', () => {
    expect(firstUnseenSeq([sent(1), sent(2)], 2, ME)).toBeNull();
    expect(firstUnseenSeq([sent(1)], null, ME)).toBeNull();
  });

  it('skips my own messages', () => {
    expect(firstUnseenSeq([sent(3, ME), sent(4)], 2, ME)).toBe(4);
  });
});

describe('advanceSeen', () => {
  it('moves to the newest sent seq', () => {
    expect(advanceSeen(null, [sent(1), sent(2)])).toBe(2);
    expect(advanceSeen(1, [sent(1), sent(7)])).toBe(7);
  });

  it('never moves backwards', () => {
    expect(advanceSeen(9, [sent(1), sent(2)])).toBe(9);
  });

  it('stays null for an empty thread', () => {
    expect(advanceSeen(null, [])).toBeNull();
  });
});
