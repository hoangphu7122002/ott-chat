import { describe, expect, it } from 'vitest';
import { arrangeFriends, countFriends } from './friendsList';

interface Friend {
  readonly id: string;
  readonly name: string | null;
}
const nameOf = (friend: Friend) => friend.name;
const friends: readonly Friend[] = [
  { id: 'a', name: 'Đức Anh' },
  { id: 'b', name: 'Bình' },
  { id: 'c', name: 'An' },
  { id: 'd', name: null },
  { id: 'e', name: 'Dung' },
];
const ids = (groups: ReturnType<typeof arrangeFriends<Friend>>) =>
  groups.map((group) => [group.letter, group.items.map((friend) => friend.id)]);

describe('arrangeFriends (FR-1.14)', () => {
  it('lists everyone under their initial, A to Z, with the nameless last', () => {
    expect(ids(arrangeFriends(friends, nameOf, { query: '', sort: 'asc' }, 'vi'))).toEqual([
      ['A', ['c']],
      ['B', ['b']],
      ['D', ['e', 'a']],
      ['#', ['d']],
    ]);
  });

  it('Z to A reverses letters and names; # stays last', () => {
    expect(ids(arrangeFriends(friends, nameOf, { query: '', sort: 'desc' }, 'vi'))).toEqual([
      ['D', ['a', 'e']],
      ['B', ['b']],
      ['A', ['c']],
      ['#', ['d']],
    ]);
  });

  it('a search ignores case and accents (đ as d) and keeps the sort', () => {
    expect(ids(arrangeFriends(friends, nameOf, { query: 'DU', sort: 'asc' }, 'vi'))).toEqual([
      ['D', ['e', 'a']],
    ]);
    expect(ids(arrangeFriends(friends, nameOf, { query: 'binh', sort: 'asc' }, 'vi'))).toEqual([
      ['B', ['b']],
    ]);
  });

  it('a search drops the nameless and finds nobody for a stranger’s name; blanks are no search', () => {
    const none = arrangeFriends(friends, nameOf, { query: 'zzz', sort: 'asc' }, 'vi');
    expect(none).toEqual([]);
    expect(countFriends(none)).toBe(0);
    expect(countFriends(arrangeFriends(friends, nameOf, { query: '  ', sort: 'asc' }, 'vi'))).toBe(5);
  });
});
