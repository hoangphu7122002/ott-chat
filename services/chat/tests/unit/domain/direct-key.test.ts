import { describe, expect, it } from 'vitest';
import { directKeyFor, peerOf } from '@chat/domain/direct-key.js';

describe('directKeyFor', () => {
  it('orders the pair so either order collides on the same key', () => {
    expect(directKeyFor('an', 'binh')).toBe(directKeyFor('binh', 'an'));
  });

  it('is `least:greatest`', () => {
    expect(directKeyFor('binh', 'an')).toBe('an:binh');
  });
});

describe('peerOf', () => {
  it('reads the other person back off the key, whichever side the caller is', () => {
    const key = directKeyFor('user-a', 'user-b');
    expect(peerOf(key, 'user-a')).toBe('user-b');
    expect(peerOf(key, 'user-b')).toBe('user-a');
  });

  it('is null for someone not in the pair', () => {
    expect(peerOf(directKeyFor('user-a', 'user-b'), 'user-c')).toBeNull();
  });
});
