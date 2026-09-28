import { describe, expect, it } from 'vitest';
import type { SystemEventDto } from '@chat/contract/api/system-event';
import { en, pluralKey, translate, vi } from '@web/shared/i18n';
import type { Catalogue, MessageKey, PluralKey, Vars } from '@web/shared/i18n';
import { addedPeopleText, rowSystemNames, systemLineText } from './system-line';
import type { SystemLineNames, SystemLineTranslate } from './system-line';

const withCatalogue = (catalogue: Catalogue): SystemLineTranslate => ({
  t: (key: MessageKey, vars?: Vars) => translate(catalogue, key, vars),
  tp: (base: PluralKey, count: number, vars?: Vars) =>
    translate(catalogue, pluralKey(base, count), { count, ...(vars ?? {}) }),
});
const EN = withCatalogue(en);
const VI = withCatalogue(vi);

const names: SystemLineNames = {
  me: 'me',
  names: new Map([
    ['me', 'Phú'],
    ['an', 'An'],
    ['binh', 'Bình'],
    ['chi', 'Chi'],
    ['dung', 'Dũng'],
  ]),
};

const line = (event: SystemEventDto, translate = EN) => systemLineText(event, names, translate);

describe('systemLineText', () => {
  it('names the actor, and says You for the signed-in user rather than their own name', () => {
    expect(line({ type: 'renamed', actorId: 'an', name: 'Lớp CO5185' })).toBe(
      'An renamed the group to “Lớp CO5185”',
    );
    expect(line({ type: 'renamed', actorId: 'me', name: 'X' })).toBe('You renamed the group to “X”');
  });

  it('says "you" as the object', () => {
    expect(line({ type: 'members_added', actorId: 'an', userIds: ['me'] })).toBe('An added you');
    expect(line({ type: 'owner_transferred', actorId: 'an', userId: 'me' })).toBe(
      'An made you the group owner',
    );
  });

  it('resolves a removed member through the lookup (formerMembers), never to an id', () => {
    const text = line({ type: 'member_removed', actorId: 'me', userId: 'binh' });
    expect(text).toBe('You removed Bình');
    const unknown = line({ type: 'member_removed', actorId: 'me', userId: 'ghost-uuid' });
    expect(unknown).toBe('You removed Unknown user');
    expect(unknown).not.toContain('ghost-uuid');
  });

  it('covers every event type in both languages, with no placeholder left over', () => {
    const events: SystemEventDto[] = [
      { type: 'group_created', actorId: 'an', name: 'G' },
      { type: 'members_added', actorId: 'an', userIds: ['binh'] },
      { type: 'member_removed', actorId: 'an', userId: 'binh' },
      { type: 'member_left', actorId: 'binh' },
      { type: 'renamed', actorId: 'an', name: 'G2' },
      { type: 'avatar_changed', actorId: 'an' },
      { type: 'owner_transferred', actorId: 'an', userId: 'binh' },
    ];
    for (const event of events) {
      for (const translate of [EN, VI]) {
        const text = line(event, translate);
        expect(text).not.toMatch(/\{\w+\}/);
        expect(text.length).toBeGreaterThan(0);
      }
    }
    expect(line({ type: 'member_left', actorId: 'binh' }, VI)).toBe('Bình đã rời nhóm');
  });
});

describe('members_added caps at "A, B and N others"', () => {
  it('one and two names are listed', () => {
    expect(addedPeopleText(['an'], names, EN)).toBe('An');
    expect(addedPeopleText(['an', 'binh'], names, EN)).toBe('An and Bình');
  });

  it('three is "A, B and 1 other" (the _one key), four is "and 2 others" (_other)', () => {
    expect(addedPeopleText(['an', 'binh', 'chi'], names, EN)).toBe('An, Bình and 1 other');
    expect(addedPeopleText(['an', 'binh', 'chi', 'dung'], names, EN)).toBe('An, Bình and 2 others');
    expect(addedPeopleText(['an', 'binh', 'chi', 'dung'], names, VI)).toBe('An, Bình và 2 người khác');
  });

  it('puts "you" first and never names anybody twice', () => {
    expect(addedPeopleText(['an', 'binh', 'me'], names, EN)).toBe('you, An and 1 other');
    expect(addedPeopleText(['an', 'an'], names, EN)).toBe('An');
  });
});

describe('rowSystemNames', () => {
  it('adds the actor name the list row carries, and a row fallback of "someone"', () => {
    const lookup = rowSystemNames(
      { lastMessageSenderId: 'x', lastMessageSenderDisplayName: 'Xuân' },
      new Map(),
    );
    const text = systemLineText(
      { type: 'member_removed', actorId: 'x', userId: 'y' },
      { me: 'me', names: lookup, unknown: EN.t('group.someone') },
      EN,
    );
    expect(text).toBe('Xuân removed someone');
  });
});

describe('QA-3: a list row names the object of a system line from lastMessageSystemPeople', () => {
  const row = (event: SystemEventDto, people: { id: string; displayName: string | null }[]) =>
    systemLineText(
      event,
      {
        me: 'bix',
        names: rowSystemNames(
          {
            lastMessageSenderId: 'olin',
            lastMessageSenderDisplayName: 'Olin',
            lastMessageSystemPeople: people,
          },
          new Map(),
        ),
        unknown: EN.t('group.someone'),
      },
      EN,
    );

  it('removed and added people are named, not "someone"', () => {
    expect(
      row({ type: 'member_removed', actorId: 'olin', userId: 'ari' }, [{ id: 'ari', displayName: 'Ari' }]),
    ).toBe('Olin removed Ari');
    expect(
      row({ type: 'members_added', actorId: 'olin', userIds: ['cyd'] }, [
        { id: 'olin', displayName: 'Olin' },
        { id: 'cyd', displayName: 'Cyd' },
      ]),
    ).toBe('Olin added Cyd');
  });

  it('the signed-in user is still "you", whatever the server names them', () => {
    expect(
      row({ type: 'owner_transferred', actorId: 'olin', userId: 'bix' }, [{ id: 'bix', displayName: 'Bix' }]),
    ).toBe('Olin made you the group owner');
  });

  it('"someone" only for an id nobody can name', () => {
    expect(
      row({ type: 'member_removed', actorId: 'olin', userId: 'ghost' }, [{ id: 'ghost', displayName: null }]),
    ).toBe('Olin removed someone');
    expect(row({ type: 'member_removed', actorId: 'olin', userId: 'ghost' }, [])).toBe(
      'Olin removed someone',
    );
  });

  it('the server name wins over a stale members page', () => {
    const names = rowSystemNames(
      {
        lastMessageSenderId: 'olin',
        lastMessageSenderDisplayName: 'Olin',
        lastMessageSystemPeople: [{ id: 'ari', displayName: 'Ari Mới' }],
      },
      new Map([['ari', 'Ari Cũ']]),
    );
    expect(names.get('ari')).toBe('Ari Mới');
  });
});
