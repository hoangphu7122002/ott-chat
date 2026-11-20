import { describe, expect, it } from 'vitest';
import { mayShowPresence, mayShowRead, readAudience } from '@chat/domain/receipt-privacy.js';

describe('mayShowRead / mayShowPresence', () => {
  it('shows only when both share', () => {
    expect(mayShowRead(true, true)).toBe(true);
    expect(mayShowRead(true, false)).toBe(false);
    expect(mayShowRead(false, true)).toBe(false);
    expect(mayShowRead(false, false)).toBe(false);
    expect(mayShowPresence(true, true)).toBe(true);
    expect(mayShowPresence(false, true)).toBe(false);
    expect(mayShowPresence(true, false)).toBe(false);
  });
});

describe('readAudience', () => {
  const share = (userId: string, showReadReceipts = true) => ({ userId, showReadReceipts });

  it('is everyone when everyone shares', () => {
    expect(readAudience('a', [share('a'), share('b'), share('c')])).toEqual(['a', 'b', 'c']);
  });

  it('leaves out members who hide theirs: they are not told who read', () => {
    expect(readAudience('a', [share('a'), share('b', false), share('c')])).toEqual(['a', 'c']);
  });

  it('is only the reader’s own devices when the reader hides theirs', () => {
    expect(readAudience('a', [share('a', false), share('b'), share('c')])).toEqual(['a']);
  });

  it('treats a reader with no flag row as sharing', () => {
    expect(readAudience('ghost', [share('b')])).toEqual(['b']);
  });
});
