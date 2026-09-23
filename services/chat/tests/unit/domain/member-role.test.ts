import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { createMemberRole } from '@chat/domain/member-role.js';

describe('MemberRole', () => {
  it('accepts "owner"', () => {
    const result = createMemberRole('owner');
    expect(isOk(result)).toBe(true);
    if (result.ok) expect(result.value.value).toBe('owner');
  });

  it('accepts "member"', () => {
    const result = createMemberRole('member');
    expect(isOk(result)).toBe(true);
    if (result.ok) expect(result.value.value).toBe('member');
  });

  it('rejects anything else', () => {
    expect(isErr(createMemberRole('admin'))).toBe(true);
    expect(isErr(createMemberRole(''))).toBe(true);
  });
});
