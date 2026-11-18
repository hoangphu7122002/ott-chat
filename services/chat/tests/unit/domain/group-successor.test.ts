import { describe, expect, it } from 'vitest';
import { chooseSuccessor } from '@chat/domain/group-successor.js';

const at = (day: number): Date => new Date(Date.UTC(2026, 0, day));

describe('chooseSuccessor (FR-2.5, D-147)', () => {
  it('picks the member who has been in the group longest', () => {
    const members = [
      { userId: 'new', joinedAt: at(9) },
      { userId: 'old', joinedAt: at(2) },
      { userId: 'mid', joinedAt: at(5) },
    ];

    expect(chooseSuccessor(members, 'owner')).toBe('old');
  });

  it('never picks the one leaving, even if they have been there longest', () => {
    const members = [
      { userId: 'owner', joinedAt: at(1) },
      { userId: 'mid', joinedAt: at(5) },
    ];

    expect(chooseSuccessor(members, 'owner')).toBe('mid');
  });

  it('two who joined together are told apart by id, whatever order they arrive in', () => {
    const a = { userId: 'a', joinedAt: at(3) };
    const b = { userId: 'b', joinedAt: at(3) };

    expect(chooseSuccessor([b, a], 'owner')).toBe('a');
    expect(chooseSuccessor([a, b], 'owner')).toBe('a');
  });

  it('nobody else in the group: no successor, the group closes', () => {
    expect(chooseSuccessor([], 'owner')).toBeNull();
    expect(chooseSuccessor([{ userId: 'owner', joinedAt: at(1) }], 'owner')).toBeNull();
  });
});
