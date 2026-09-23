import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { createGroupName } from '@chat/domain/group-name.js';

describe('GroupName', () => {
  it('trims surrounding whitespace', () => {
    const result = createGroupName('  Study Group  ');
    expect(isOk(result)).toBe(true);
    if (result.ok) expect(result.value.value).toBe('Study Group');
  });

  it('rejects an empty name', () => {
    expect(isErr(createGroupName(''))).toBe(true);
    expect(isErr(createGroupName('   '))).toBe(true);
  });

  it('accepts exactly 60 characters after trimming', () => {
    const name = 'a'.repeat(60);
    expect(isOk(createGroupName(name))).toBe(true);
  });

  it('rejects more than 60 characters after trimming', () => {
    const name = 'a'.repeat(61);
    expect(isErr(createGroupName(name))).toBe(true);
  });
});
