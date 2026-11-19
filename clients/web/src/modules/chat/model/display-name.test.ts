import { describe, expect, it } from 'vitest';
import type { MemberDto } from '@chat/contract/api/member';
import { en } from '@web/shared/i18n';
import {
  DISPLAY_NAME_MAX,
  UNKNOWN_PERSON_KEY,
  initialsOf,
  isValidDisplayName,
  nameByUserId,
  normaliseDisplayName,
  personName,
} from './display-name';

/** The wording a caller hands in. The key is what this module owns; the words are `en.ts`'s. */
const UNKNOWN = en[UNKNOWN_PERSON_KEY];

const member = (userId: string, displayName: string | null): MemberDto => ({
  userId,
  role: 'member',
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  displayName,
});

describe('personName', () => {
  it('trims what identity gave', () => {
    expect(personName('  Nguyễn Hoàng Phú  ', UNKNOWN)).toBe('Nguyễn Hoàng Phú');
  });

  it('falls back to one wording when identity has no profile row', () => {
    expect(personName(null, UNKNOWN)).toBe(UNKNOWN);
    expect(personName(undefined, UNKNOWN)).toBe(UNKNOWN);
  });

  it('treats an all-whitespace name as no name — otherwise a preview reads ": hello"', () => {
    expect(personName('   ', UNKNOWN)).toBe(UNKNOWN);
  });

  it('is the same key in both catalogues, so no screen can pick a different wording', () => {
    expect(UNKNOWN_PERSON_KEY).toBe('person.unknown');
  });

  it('never returns anything that could be an id', () => {
    expect(personName(null, UNKNOWN)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/i);
  });
});

describe('nameByUserId', () => {
  it('spans current and former members, so a departed sender keeps their name', () => {
    const lookup = nameByUserId([member('u-1', 'An')], [member('u-gone', 'Trần Thị Bình')]);
    expect(lookup.get('u-1')).toBe('An');
    expect(lookup.get('u-gone')).toBe('Trần Thị Bình');
  });

  it('omits a member identity could not name, rather than storing the fallback', () => {
    const lookup = nameByUserId([member('u-1', null)]);
    expect(lookup.has('u-1')).toBe(false);
    // …which the caller collapses to the one fallback anyway.
    expect(personName(lookup.get('u-1'), UNKNOWN)).toBe(UNKNOWN);
  });

  it('lets a current membership win over the same user as a former member', () => {
    const lookup = nameByUserId([member('u-1', 'An (rejoined)')], [member('u-1', 'An (old)')]);
    expect(lookup.get('u-1')).toBe('An (rejoined)');
  });

  it('works with no former members at all', () => {
    expect(nameByUserId([member('u-1', 'An')]).get('u-1')).toBe('An');
  });
});

describe('initialsOf', () => {
  it('takes the first and last word', () => {
    expect(initialsOf('Nguyễn Hoàng Phú')).toBe('NP');
  });

  it('uppercases with the Vietnamese locale, so đ becomes Đ and not D', () => {
    expect(initialsOf('đặng văn')).toBe('ĐV');
  });

  it('handles a single word', () => {
    expect(initialsOf('An')).toBe('A');
  });

  it('never returns an empty string', () => {
    expect(initialsOf('   ')).toBe('?');
  });
});

describe('isValidDisplayName / normaliseDisplayName', () => {
  it('accepts 1–50 trimmed characters and rejects blank, >50 or control characters', () => {
    expect(isValidDisplayName('  An Nguyễn  ')).toBe(true);
    expect(normaliseDisplayName('  An Nguyễn  ')).toBe('An Nguyễn');
    expect(isValidDisplayName('a'.repeat(DISPLAY_NAME_MAX))).toBe(true);
    expect(isValidDisplayName('a'.repeat(DISPLAY_NAME_MAX + 1))).toBe(false);
    expect(isValidDisplayName('   ')).toBe(false);
    expect(normaliseDisplayName('   ')).toBeNull();
    expect(isValidDisplayName('An\nNguyễn')).toBe(false);
  });
});
