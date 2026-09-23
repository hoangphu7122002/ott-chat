import { describe, expect, it } from 'vitest';
import { directKeyFor } from '@chat/domain/direct-key.js';

describe('directKeyFor', () => {
  it('orders the pair so either order collides on the same key', () => {
    expect(directKeyFor('an', 'binh')).toBe(directKeyFor('binh', 'an'));
  });

  it('is `least:greatest`', () => {
    expect(directKeyFor('binh', 'an')).toBe('an:binh');
  });
});
