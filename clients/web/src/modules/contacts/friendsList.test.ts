import { describe, expect, it } from 'vitest';
import { arrangeFriends, countFriends, splitOnline } from './friendsList';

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

describe('splitOnline (FR-3.10, D-181)', () => {
  const asc = arrangeFriends(friends, nameOf, { query: '', sort: 'asc' }, 'vi');
  const idOf = (friend: Friend) => friend.id;

  it('puts the online friends first as one list in the arranged order, and keeps the others in their letters', () => {
    const split = splitOnline(asc, idOf, new Set(['a', 'c']));

    expect(split.online.map(idOf)).toEqual(['c', 'a']); // An, then Đức Anh — the A–Z order they had
    expect(ids(split.groups)).toEqual([
      ['B', ['b']],
      ['D', ['e']],
      ['#', ['d']],
    ]);
  });

  it('drops a letter whose people all moved up, and shows each friend exactly once', () => {
    const split = splitOnline(asc, idOf, new Set(['b']));

    expect(split.groups.map((group) => group.letter)).toEqual(['A', 'D', '#']);
    expect(split.online.length + countFriends(split.groups)).toBe(5);
  });

  it('follows the sort: Z to A reverses the online list too', () => {
    const desc = arrangeFriends(friends, nameOf, { query: '', sort: 'desc' }, 'vi');

    expect(splitOnline(desc, idOf, new Set(['a', 'c'])).online.map(idOf)).toEqual(['a', 'c']);
  });

  it('follows the filter: an online friend the search does not match is not shown at all', () => {
    const filtered = arrangeFriends(friends, nameOf, { query: 'binh', sort: 'asc' }, 'vi');
    const split = splitOnline(filtered, idOf, new Set(['a', 'c']));

    expect(split.online).toEqual([]);
    expect(ids(split.groups)).toEqual([['B', ['b']]]);
  });

  it('nobody online (or nothing read yet) leaves the list exactly as it was', () => {
    const split = splitOnline(asc, idOf, new Set());

    expect(split.online).toEqual([]);
    expect(split.groups).toEqual(asc);
  });

  it('an online id that is not a friend here changes nothing', () => {
    const split = splitOnline(asc, idOf, new Set(['stranger']));

    expect(split.online).toEqual([]);
    expect(countFriends(split.groups)).toBe(5);
  });
});
