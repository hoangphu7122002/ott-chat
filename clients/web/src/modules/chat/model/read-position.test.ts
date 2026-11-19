import { describe, expect, it } from 'vitest';
import type { MemberDto } from '@chat/contract/api/member';
import {
  highestVisibleSeq,
  ownReadSeq,
  seenByCount,
  shouldSendRead,
  withAdvancedDelivered,
  withAdvancedRead,
} from './read-position';
import type { ChatMessage } from './types';

const sent = (seq: number): ChatMessage => ({
  status: 'sent',
  id: `m-${seq}`,
  conversationId: 'c-1',
  senderId: 'u-other',
  kind: 'text',
  body: `message ${seq}`,
  senderDisplayName: null,
  clientMsgId: `client-${seq}`,
  seq,
  createdAt: '2026-01-01T00:00:00.000Z',
});

const sending = (clientMsgId: string): ChatMessage => ({
  status: 'sending',
  conversationId: 'c-1',
  senderId: 'u-me',
  kind: 'text',
  body: 'in flight',
  clientMsgId,
  createdAt: '2026-01-01T00:00:00.000Z',
});

const member = (userId: string, lastReadSeq: number): MemberDto => ({
  userId,
  role: 'member',
  joinedAtSeq: 0,
  lastReadSeq,
  lastDeliveredSeq: lastReadSeq,
  displayName: null,
});

describe('highestVisibleSeq', () => {
  it('reports one mark for a whole screenful, not one per message', () => {
    expect(highestVisibleSeq([sent(3), sent(7), sent(5)])).toBe(7);
  });

  it('ignores messages still in flight — they have no seq to report', () => {
    expect(highestVisibleSeq([sending('a'), sending('b')])).toBeNull();
    expect(highestVisibleSeq([sent(2), sending('a')])).toBe(2);
  });

  it('is null for an empty screen', () => {
    expect(highestVisibleSeq([])).toBeNull();
  });
});

describe('shouldSendRead', () => {
  it('sends only when the mark actually moves forward', () => {
    expect(shouldSendRead(5, 3)).toBe(true);
    expect(shouldSendRead(3, 3)).toBe(false);
    expect(shouldSendRead(2, 3)).toBe(false);
    expect(shouldSendRead(null, 0)).toBe(false);
  });

  it('scrolling back up over what was already read sends nothing', () => {
    // The whole point: this endpoint is the first place a client can generate
    // real write load, and scrolling up is the commonest way to generate it.
    const alreadySent = 40;
    const scrollingUp = [38, 30, 12, 4];
    expect(scrollingUp.filter((seq) => shouldSendRead(seq, alreadySent))).toEqual([]);
  });
});

describe('seenByCount', () => {
  const members = [member('me', 9), member('a', 5), member('b', 2), member('c', 5)];

  it('counts the others at or past the seq — a high-water mark, so >= is the test', () => {
    expect(seenByCount(members, 5, 'me')).toBe(2);
    expect(seenByCount(members, 2, 'me')).toBe(3);
    expect(seenByCount(members, 6, 'me')).toBe(0);
  });

  it('never counts the caller — "seen by 1" meaning yourself is not information', () => {
    expect(seenByCount([member('me', 100)], 1, 'me')).toBe(0);
  });
});

describe('ownReadSeq', () => {
  it('reads the caller’s own mark back, which is how a reconnect recovers it', () => {
    expect(ownReadSeq([member('me', 12), member('a', 3)], 'me')).toBe(12);
  });

  it('is 0 when the caller is not in the list rather than throwing', () => {
    expect(ownReadSeq([member('a', 3)], 'me')).toBe(0);
  });
});

describe('withAdvancedDelivered (a DeliveredFrame applied to the members, D-165)', () => {
  const delivered = (userId: string, lastDeliveredSeq: number): MemberDto => ({
    ...member(userId, 0),
    lastDeliveredSeq,
  });

  it('raises that member’s delivery mark only, and leaves everyone else and the read mark alone', () => {
    const members = [delivered('a', 3), delivered('b', 1)];

    const next = withAdvancedDelivered(members, 'b', 6);

    expect(next.map((m) => [m.userId, m.lastDeliveredSeq, m.lastReadSeq])).toEqual([
      ['a', 3, 0],
      ['b', 6, 0],
    ]);
    expect(next[0]).toBe(members[0]);
  });

  it('never lowers a mark — a late or replayed frame is a no-op, by identity', () => {
    const members = [delivered('a', 5)];

    expect(withAdvancedDelivered(members, 'a', 5)).toBe(members);
    expect(withAdvancedDelivered(members, 'a', 2)).toBe(members);
  });

  it('ignores someone who is not in the list rather than inventing a row', () => {
    const members = [delivered('a', 5)];

    expect(withAdvancedDelivered(members, 'stranger', 9)).toBe(members);
  });
});

describe('withAdvancedRead lifts delivery with it (D-165: delivered >= read, always)', () => {
  it('a read past the delivery mark drags the delivery mark along', () => {
    const next = withAdvancedRead([{ ...member('a', 0), lastDeliveredSeq: 2 }], 'a', 6);
    expect(next[0]).toMatchObject({ lastReadSeq: 6, lastDeliveredSeq: 6 });
  });

  it('a read below the delivery mark leaves delivery where it was', () => {
    const next = withAdvancedRead([{ ...member('a', 0), lastDeliveredSeq: 9 }], 'a', 6);
    expect(next[0]).toMatchObject({ lastReadSeq: 6, lastDeliveredSeq: 9 });
  });
});

describe('withAdvancedRead (a ReadFrame applied to the members)', () => {
  it('raises that member’s mark and leaves everyone else alone', () => {
    const members = [member('a', 3), member('b', 1)];

    const next = withAdvancedRead(members, 'b', 6);

    expect(next.map((m) => [m.userId, m.lastReadSeq])).toEqual([
      ['a', 3],
      ['b', 6],
    ]);
    expect(next[0]).toBe(members[0]);
  });

  it('never lowers a mark — a late or replayed frame is a no-op, by identity', () => {
    const members = [member('a', 5)];

    expect(withAdvancedRead(members, 'a', 5)).toBe(members);
    expect(withAdvancedRead(members, 'a', 2)).toBe(members);
  });

  it('ignores someone who is not in the list rather than inventing a row', () => {
    const members = [member('a', 5)];

    expect(withAdvancedRead(members, 'stranger', 9)).toBe(members);
  });

  it('moves "seen by" the moment the frame lands', () => {
    const before = [member('me', 9), member('them', 2)];
    expect(seenByCount(before, 7, 'me')).toBe(0);

    expect(seenByCount(withAdvancedRead(before, 'them', 7), 7, 'me')).toBe(1);
  });
});
