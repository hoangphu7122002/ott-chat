import { describe, expect, it } from 'vitest';
import { historyAccess, type Membership } from '@chat/domain/membership.js';

const member = (over: Partial<Membership> = {}): Membership => ({
  conversationId: 'c',
  userId: 'u',
  role: { value: 'member' },
  joinedAtSeq: 3,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
  ...over,
});

describe('historyAccess (D-163)', () => {
  it('a member reads above their floor with no ceiling', () => {
    expect(historyAccess(member())).toEqual({ floor: 3, ceiling: null });
  });

  it('a former member reads between their floor and the seq they left at', () => {
    expect(historyAccess(member({ deletedAt: new Date(), leftAtSeq: 9 }))).toEqual({ floor: 3, ceiling: 9 });
  });

  it('a former member nothing sealed reads nothing', () => {
    expect(historyAccess(member({ deletedAt: new Date() }))).toBeNull();
    expect(historyAccess(member({ deletedAt: new Date(), leftAtSeq: null }))).toBeNull();
  });

  it('a stranger reads nothing', () => {
    expect(historyAccess(null)).toBeNull();
  });
});
