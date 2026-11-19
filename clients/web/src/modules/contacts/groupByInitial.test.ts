import { describe, expect, it } from 'vitest';
import { OTHER_GROUP, foldName, groupByInitial, initialOf } from './groupByInitial';

const name = (value: string | null) => value;

describe('initialOf', () => {
  it('files accented and plain forms of a letter together', () => {
    expect(initialOf('Ân')).toBe('A');
    expect(initialOf('an')).toBe('A');
    expect(initialOf('Ấn')).toBe('A');
  });

  it('files Vietnamese đ under D', () => {
    expect(initialOf('Đức')).toBe('D');
    expect(initialOf('đạt')).toBe('D');
  });

  it('puts a digit, a symbol and a missing name under #', () => {
    expect(initialOf('7-Eleven')).toBe(OTHER_GROUP);
    expect(initialOf('😀')).toBe(OTHER_GROUP);
    expect(initialOf('')).toBe(OTHER_GROUP);
    expect(initialOf(null)).toBe(OTHER_GROUP);
  });
});

describe('groupByInitial', () => {
  it('orders groups A to Z with # last, and names inside a group alphabetically', () => {
    const groups = groupByInitial(['Chi', null, 'Bình', 'An', 'Ân Võ', '9lives', 'Cường'], name, 'vi');
    expect(groups.map((group) => group.letter)).toEqual(['A', 'B', 'C', OTHER_GROUP]);
    expect(groups[0]?.items).toEqual(['An', 'Ân Võ']);
    expect(groups[2]?.items).toEqual(['Chi', 'Cường']);
    expect(groups[3]?.items).toEqual(['9lives', null]);
  });

  it('Z to A reverses the groups and the names, and still puts # last', () => {
    const groups = groupByInitial(
      ['Chi', null, 'Bình', 'An', 'Ân Võ', '9lives', 'Cường'],
      name,
      'vi',
      'desc',
    );
    expect(groups.map((group) => group.letter)).toEqual(['C', 'B', 'A', OTHER_GROUP]);
    expect(groups[0]?.items).toEqual(['Cường', 'Chi']);
    expect(groups[2]?.items).toEqual(['Ân Võ', 'An']);
    expect(groups[3]?.items).toEqual(['9lives', null]);
  });

  it('is empty for no contacts and does not mutate its input', () => {
    expect(groupByInitial([], name, 'en')).toEqual([]);
    const input = ['b', 'a'];
    groupByInitial(input, name, 'en');
    expect(input).toEqual(['b', 'a']);
  });
});

describe('foldName', () => {
  it('lower-cases and drops accents, đ included, so a typed "duc" finds "Đức"', () => {
    expect(foldName('  Đức  ')).toBe('duc');
    expect(foldName('NGUYỄN Hoàng')).toBe('nguyen hoang');
  });
});
