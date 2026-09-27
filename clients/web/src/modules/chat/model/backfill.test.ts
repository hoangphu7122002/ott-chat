// Run just this file (no jsdom / testing-library are installed for @ott/web):
// `pnpm exec vitest run clients/web/src/modules/chat/model` from the repo
// root — no `--config` needed, `model/` has no aliases to resolve at runtime.
import { describe, expect, it } from 'vitest';
import { hasCaughtUpOnBackfill, highestKnownSeq } from './backfill';
import type { SendingMessage, SentMessage } from './types';

function sent(seq: number): SentMessage {
  return {
    status: 'sent',
    id: `m${seq}`,
    conversationId: 'c1',
    senderId: 'u1',
    kind: 'text',
    body: 'hi',
    senderDisplayName: null,
    clientMsgId: `client-${seq}`,
    seq,
    createdAt: '2026-09-23T00:00:00.000Z',
  };
}

function sending(): SendingMessage {
  return {
    status: 'sending',
    clientMsgId: 'client-optimistic',
    conversationId: 'c1',
    senderId: 'u1',
    kind: 'text',
    body: 'hi',
    createdAt: '2026-09-23T00:00:00.000Z',
  };
}

describe('highestKnownSeq', () => {
  it('is 0 for an empty list — every real seq is >= 1 (FR-3.3)', () => {
    expect(highestKnownSeq([])).toBe(0);
  });

  it('ignores a sending message — it has no seq yet', () => {
    expect(highestKnownSeq([sent(3), sending()])).toBe(3);
  });

  it('is the highest seq among sent messages, regardless of list order', () => {
    expect(highestKnownSeq([sent(5), sent(1), sent(3)])).toBe(5);
  });
});

describe('hasCaughtUpOnBackfill', () => {
  it('stops once there is no more history at all, however far behind the client was', () => {
    expect(hasCaughtUpOnBackfill(null, 40, 0)).toBe(true);
  });

  it('keeps going when the page fetched is entirely newer than what the client already had', () => {
    // Release #4's exact case this fixes: a conversation missed more than
    // one page's worth of messages while the socket was down. The client
    // already knew up to seq 10; the newest page only reaches back to 60 —
    // there is a whole page of history still missing in between.
    expect(hasCaughtUpOnBackfill(59, 60, 10)).toBe(false);
  });

  it('stops once the page reaches a seq the client already had', () => {
    expect(hasCaughtUpOnBackfill(9, 10, 10)).toBe(true);
  });

  it('stops on an empty page — nothing left to reconcile', () => {
    expect(hasCaughtUpOnBackfill(5, null, 10)).toBe(true);
  });
});
