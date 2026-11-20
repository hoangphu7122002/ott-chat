import { describe, expect, it } from 'vitest';
import type { MemberDto } from '@chat/contract/api/member';
import {
  RECEIPT_DETAIL_LIMIT,
  capped,
  deliveredThrough,
  newestOwnSeq,
  receiptStatus,
  receiptsFor,
} from './delivery-status';
import type { ChatMessage } from './types';

const member = (userId: string, lastReadSeq: number, lastDeliveredSeq: number): MemberDto => ({
  userId,
  role: 'member',
  joinedAtSeq: 0,
  lastReadSeq,
  lastDeliveredSeq,
  displayName: userId,
});

const sent = (seq: number, senderId: string, kind: 'text' | 'system' = 'text'): ChatMessage => ({
  status: 'sent',
  id: `m-${seq}`,
  conversationId: 'c-1',
  senderId,
  kind,
  body: `message ${seq}`,
  senderDisplayName: null,
  clientMsgId: `client-${seq}`,
  seq,
  createdAt: '2026-01-01T00:00:00.000Z',
});

const ME = 'me';

describe('receiptStatus — one direct conversation (a group of one other person)', () => {
  it('is Sent while the other person’s device has stored nothing of it', () => {
    expect(receiptStatus([member(ME, 5, 5), member('an', 0, 3)], 5, ME)).toBe('sent');
  });

  it('is Delivered once their delivery mark reaches it and their read mark has not', () => {
    expect(receiptStatus([member(ME, 5, 5), member('an', 2, 5)], 5, ME)).toBe('delivered');
  });

  it('is Seen once their read mark reaches it', () => {
    expect(receiptStatus([member(ME, 5, 5), member('an', 5, 5)], 5, ME)).toBe('seen');
  });

  it('is judged per message: an older one is Seen while the newer one is only Delivered', () => {
    const roster = [member(ME, 9, 9), member('an', 4, 9)];
    expect(receiptStatus(roster, 4, ME)).toBe('seen');
    expect(receiptStatus(roster, 9, ME)).toBe('delivered');
  });

  it('takes a read mark that outran its delivery mark as delivered too (read implies delivered)', () => {
    expect(receiptStatus([member(ME, 5, 5), member('an', 7, 0)], 7, ME)).toBe('seen');
    expect(deliveredThrough(member('an', 7, 0))).toBe(7);
  });

  it('is Sent for a conversation with nobody else in it', () => {
    expect(receiptStatus([member(ME, 5, 5)], 5, ME)).toBe('sent');
    expect(receiptStatus([], 5, ME)).toBe('sent');
  });
});

describe('receiptStatus — a group aggregates by the minimum over the OTHER live members', () => {
  const group = (...others: MemberDto[]) => [member(ME, 9, 9), ...others];

  it('is Sent while any one member has not stored it', () => {
    expect(receiptStatus(group(member('an', 0, 9), member('bo', 0, 3), member('cy', 0, 9)), 9, ME)).toBe(
      'sent',
    );
  });

  it('is Delivered when every member has stored it, however many have read it', () => {
    expect(receiptStatus(group(member('an', 9, 9), member('bo', 0, 9), member('cy', 0, 9)), 9, ME)).toBe(
      'delivered',
    );
  });

  it('is Seen only when every member has read it: the slowest reader decides', () => {
    expect(receiptStatus(group(member('an', 9, 9), member('bo', 9, 9), member('cy', 8, 9)), 9, ME)).toBe(
      'delivered',
    );
    expect(receiptStatus(group(member('an', 9, 9), member('bo', 9, 9), member('cy', 9, 9)), 9, ME)).toBe(
      'seen',
    );
  });

  it('never counts the caller: their own cursor is not a recipient', () => {
    expect(receiptStatus([member(ME, 99, 99), member('an', 0, 0)], 5, ME)).toBe('sent');
  });

  it('never counts a former member: a frozen cursor must not decide (D-163)', () => {
    // `receiptStatus` takes `items` only; the caller passes live members. A
    // former member's cursor, stuck at 0, would hold the group at Sent forever
    // if it were in the list, and a test that includes it shows exactly that.
    const live = group(member('an', 9, 9));
    const former = member('gone', 0, 0);
    expect(receiptStatus(live, 9, ME)).toBe('seen');
    expect(receiptStatus([...live, former], 9, ME)).toBe('sent');
  });
});

describe('receiptsFor — the detail sheet’s three groups', () => {
  it('puts each other member in exactly one of seen / delivered / pending, and leaves the caller out', () => {
    const roster = [
      member(ME, 9, 9),
      member('seen', 9, 9),
      member('stored', 3, 9),
      member('offline', 0, 4),
      member('fresh', 0, 0),
    ];

    const { seen, delivered, pending } = receiptsFor(roster, 9, ME);

    expect(seen.map((m) => m.userId)).toEqual(['seen']);
    expect(delivered.map((m) => m.userId)).toEqual(['stored']);
    expect(pending.map((m) => m.userId)).toEqual(['offline', 'fresh']);
  });

  it('a member at the boundary is in the more advanced group: the test is >=, not >', () => {
    const { seen, delivered } = receiptsFor([member('an', 5, 5), member('bo', 0, 5)], 5, ME);
    expect(seen).toHaveLength(1);
    expect(delivered).toHaveLength(1);
  });
});

describe('newestOwnSeq — the status line sits under one message only', () => {
  it('is the newest of the caller’s own sent messages', () => {
    expect(newestOwnSeq([sent(1, ME), sent(2, 'an'), sent(3, ME), sent(4, 'an')], ME)).toBe(3);
  });

  it('skips a system line even when the caller caused it', () => {
    expect(newestOwnSeq([sent(1, ME), sent(2, ME, 'system')], ME)).toBe(1);
  });

  it('skips a message still sending: it has no seq and draws its own state', () => {
    const sending: ChatMessage = {
      status: 'sending',
      conversationId: 'c-1',
      senderId: ME,
      kind: 'text',
      body: 'in flight',
      clientMsgId: 'x',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    expect(newestOwnSeq([sent(1, ME), sending], ME)).toBe(1);
  });

  it('is null when the caller has written nothing', () => {
    expect(newestOwnSeq([sent(1, 'an')], ME)).toBeNull();
    expect(newestOwnSeq([], ME)).toBeNull();
  });
});

describe('capped — a big group cannot render a thousand rows', () => {
  it('keeps the first RECEIPT_DETAIL_LIMIT and counts the rest', () => {
    const list = Array.from({ length: RECEIPT_DETAIL_LIMIT + 7 }, (_, i) => i);
    const { shown, hidden } = capped(list);
    expect(shown).toHaveLength(RECEIPT_DETAIL_LIMIT);
    expect(hidden).toBe(7);
  });

  it('hides nothing at or under the limit', () => {
    expect(capped([1, 2, 3])).toEqual({ shown: [1, 2, 3], hidden: 0 });
    expect(capped(Array.from({ length: RECEIPT_DETAIL_LIMIT }, (_, i) => i)).hidden).toBe(0);
  });
});

// FR-3.9, D-173 — a member whose read position is withheld from you is not waited for.
describe('receipts with read receipts off (readHidden)', () => {
  const hiddenMember = (userId: string, lastDeliveredSeq: number): MemberDto => ({
    ...member(userId, 0, lastDeliveredSeq),
    readHidden: true,
  });

  it('a direct conversation with a hidden person never reaches Seen, only Delivered', () => {
    expect(receiptStatus([member(ME, 5, 5), hiddenMember('an', 5)], 5, ME)).toBe('delivered');
    expect(receiptStatus([member(ME, 5, 5), hiddenMember('an', 2)], 5, ME)).toBe('sent');
  });

  it('a group is Seen when everyone who shares has read it, hidden members excluded from the minimum', () => {
    const members = [member(ME, 5, 5), member('an', 5, 5), hiddenMember('binh', 5)];
    expect(receiptStatus(members, 5, ME)).toBe('seen');
  });

  it('a group is not Seen while one sharing member has not read it', () => {
    const members = [member(ME, 5, 5), member('an', 5, 5), member('cuong', 0, 5), hiddenMember('binh', 5)];
    expect(receiptStatus(members, 5, ME)).toBe('delivered');
  });

  it('keeps the hidden member out of seen and in delivered or pending by delivery', () => {
    const { seen, delivered, pending, hidden } = receiptsFor(
      [member(ME, 5, 5), hiddenMember('a', 5), hiddenMember('b', 1)],
      5,
      ME,
    );
    expect(seen).toEqual([]);
    expect(delivered.map((m) => m.userId)).toEqual(['a']);
    expect(pending.map((m) => m.userId)).toEqual(['b']);
    expect(hidden.map((m) => m.userId)).toEqual(['a', 'b']);
  });

  it('does not trust a hidden member whose server forgot to zero the read mark', () => {
    const leaky: MemberDto = { ...member('an', 9, 9), readHidden: true };
    expect(receiptsFor([member(ME, 5, 5), leaky], 5, ME).seen).toEqual([]);
  });
});
