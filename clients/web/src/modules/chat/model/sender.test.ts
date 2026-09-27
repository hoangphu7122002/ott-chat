import { describe, expect, it } from 'vitest';
import type { MemberDto } from '@chat/contract/api/member';
import { senderName } from './sender';

const member = (userId: string, displayName: string | null): MemberDto => ({
  userId,
  displayName,
  role: 'member',
  joinedAtSeq: 0,
  lastReadSeq: 0,
});

describe('senderName', () => {
  it("is the sender's current display name (FR-1.3)", () => {
    expect(senderName([member('a', 'Alice'), member('b', 'Bob')], 'b')).toBe('Bob');
  });

  it('is null for a sender not in the list, or with no profile — never the raw id', () => {
    expect(senderName([member('a', 'Alice')], 'gone')).toBeNull();
    expect(senderName([member('a', null)], 'a')).toBeNull();
  });
});
