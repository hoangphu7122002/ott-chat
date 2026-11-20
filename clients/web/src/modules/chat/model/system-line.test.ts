import { describe, expect, it } from 'vitest';
import type { SystemEventDto } from '@chat/contract/api/system-event';
import { en, pluralKey, translate, vi } from '@web/shared/i18n';
import type { Catalogue, MessageKey, PluralKey, Vars } from '@web/shared/i18n';
import {
  addedPeopleText,
  callStartedAt,
  rowSystemNames,
  systemEventPeople,
  systemLineText,
  threadSystemNames,
  unresolvedPeople,
} from './system-line';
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
      { type: 'member_joined', actorId: 'binh' },
      { type: 'renamed', actorId: 'an', name: 'G2' },
      { type: 'avatar_changed', actorId: 'an' },
      { type: 'owner_transferred', actorId: 'an', userId: 'binh' },
      { type: 'message_pinned', actorId: 'an', messageId: 'm1' },
      { type: 'message_unpinned', actorId: 'an' },
      {
        type: 'call_ended',
        actorId: 'an',
        callId: 'c',
        media: 'voice',
        outcome: 'completed',
        durationSec: 192,
      },
      { type: 'call_ended', actorId: 'an', callId: 'c', media: 'video', outcome: 'missed', durationSec: 0 },
      { type: 'call_ended', actorId: 'an', callId: 'c', media: 'voice', outcome: 'declined', durationSec: 0 },
    ];
    for (const event of events) {
      for (const translate of [EN, VI]) {
        const text = line(event, translate);
        expect(text).not.toMatch(/\{\w+\}/);
        expect(text.length).toBeGreaterThan(0);
      }
    }
    expect(line({ type: 'member_left', actorId: 'binh' }, VI)).toBe('Bình đã rời nhóm');
    expect(line({ type: 'member_joined', actorId: 'binh' }, VI)).toBe(
      'Bình đã tham gia nhóm bằng liên kết mời',
    );
  });
});

describe('the call log (FR-14.2, D-153)', () => {
  const call = (
    outcome: 'completed' | 'missed' | 'declined',
    actorId = 'an',
    media: 'voice' | 'video' = 'voice',
    durationSec = 0,
  ): SystemEventDto => ({ type: 'call_ended', actorId, callId: 'c', media, outcome, durationSec });

  it('says how long a completed call was, as a clock', () => {
    expect(line(call('completed', 'an', 'voice', 192))).toBe('Voice call, 3:12');
    expect(line(call('completed', 'me', 'video', 3723))).toBe('Video call, 1:02:03');
    expect(line(call('completed', 'an', 'voice', 192), VI)).toBe('Cuộc gọi thoại, 3:12');
  });

  it('reads differently to the caller and the callee: the callee missed it, the caller got no answer', () => {
    expect(line(call('missed', 'an'))).toBe('Missed call');
    expect(line(call('missed', 'an', 'video'))).toBe('Missed video call');
    expect(line(call('missed', 'me'))).toBe('No answer');
    expect(line(call('declined', 'me'))).toBe('Call declined');
    expect(line(call('declined', 'an'))).toBe('Declined call');
  });

  describe('the start time beside the length (BUG-003)', () => {
    // Built from local parts, so the clock the reader sees is the same in any CI zone.
    const endedAt = (h: number, m: number, s = 0, day = 19) => new Date(2026, 10, day, h, m, s).toISOString();
    const at = (createdAt: string, locale = 'en') =>
      systemLineText(call('completed', 'an', 'video', 19), names, EN, { createdAt, locale });

    it('prints when the call began, not when it ended', () => {
      // Ended 23:52:30 after 19 s: it began at 23:52:11.
      expect(at(endedAt(23, 52, 30))).toBe('Video call · 23:52 · 0:19');
    });

    it('is in Vietnamese too', () => {
      expect(
        systemLineText(call('completed', 'an', 'voice', 192), names, VI, {
          createdAt: endedAt(10, 5, 0),
          locale: 'vi',
        }),
      ).toBe('Cuộc gọi thoại · 10:01 · 3:12');
    });

    it('crosses midnight: a call that ended at 00:00:10 after 30 s began at 23:59', () => {
      expect(
        systemLineText(call('completed', 'an', 'voice', 30), names, EN, {
          createdAt: endedAt(0, 0, 10),
          locale: 'en',
        }),
      ).toBe('Voice call · 23:59 · 0:30');
      expect(callStartedAt(endedAt(0, 0, 10), 30)).toBe(endedAt(23, 59, 40, 18));
    });

    it('falls back to the plain line without a time to print', () => {
      expect(line(call('completed', 'an', 'video', 19))).toBe('Video call, 0:19');
      expect(at('not a date')).toBe('Video call, 0:19');
    });

    it('prints the log time on calls that never connected: there is no length to subtract', () => {
      const when = { createdAt: endedAt(23, 51), locale: 'en' };
      expect(systemLineText(call('missed', 'me'), names, EN, when)).toBe('No answer · 23:51');
      expect(systemLineText(call('missed', 'binh', 'video'), names, EN, when)).toBe(
        'Missed video call · 23:51',
      );
      expect(systemLineText(call('missed', 'binh'), names, VI, { ...when, locale: 'vi' })).toBe(
        'Cuộc gọi nhỡ · 23:51',
      );
      expect(systemLineText(call('declined', 'me'), names, EN, when)).toBe('Call declined · 23:51');
    });

    it('stays the bare sentence without a time (list rows, unreadable dates)', () => {
      expect(systemLineText(call('missed', 'binh'), names, EN)).toBe('Missed call');
      expect(systemLineText(call('missed', 'binh'), names, EN, { createdAt: 'nope', locale: 'en' })).toBe(
        'Missed call',
      );
    });
  });

  it('names nobody, so the thread never waits on the members page to draw it', () => {
    expect(systemEventPeople(call('missed'))).toEqual([]);
    expect(unresolvedPeople(call('missed'), new Map(), 'me')).toEqual([]);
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

describe('QA-5: a thread system line resolves systemPeople, then members, then senderDisplayName', () => {
  const event: SystemEventDto = { type: 'member_removed', actorId: 'oli', userId: 'ada' };

  it('names everybody from systemPeople alone, before the members page has arrived', () => {
    const names = threadSystemNames(
      {
        senderId: 'oli',
        senderDisplayName: 'Oli',
        systemPeople: [
          { id: 'oli', displayName: 'Oli' },
          { id: 'ada', displayName: 'Ada' },
        ],
      },
      new Map(),
    );
    expect(unresolvedPeople(event, names, 'bo')).toEqual([]);
    expect(systemLineText(event, { me: 'bo', names }, EN)).toBe('Oli removed Ada');
  });

  it('order: systemPeople beats the members page, and the members page beats senderDisplayName', () => {
    const names = threadSystemNames(
      {
        senderId: 'oli',
        senderDisplayName: 'Oli (old)',
        systemPeople: [{ id: 'ada', displayName: 'Ada (now)' }],
      },
      new Map([
        ['oli', 'Oli (members)'],
        ['ada', 'Ada (members)'],
      ]),
    );
    expect(names.get('ada')).toBe('Ada (now)');
    expect(names.get('oli')).toBe('Oli (members)');
    expect(threadSystemNames({ senderId: 'oli', senderDisplayName: 'Oli' }, new Map()).get('oli')).toBe(
      'Oli',
    );
  });

  it('"you" beats every source for the signed-in user', () => {
    const names = threadSystemNames(
      { senderId: 'oli', senderDisplayName: 'Oli', systemPeople: [{ id: 'bo', displayName: 'Bo' }] },
      new Map(),
    );
    const transfer: SystemEventDto = { type: 'owner_transferred', actorId: 'oli', userId: 'bo' };
    expect(systemLineText(transfer, { me: 'bo', names }, EN)).toBe('Oli made you the group owner');
    expect(unresolvedPeople(transfer, new Map(), 'bo')).toEqual(['oli']);
  });

  it('reports who is still unnamed (the actor alone is known from the message)', () => {
    const names = threadSystemNames({ senderId: 'oli', senderDisplayName: 'Oli' }, new Map());
    expect(unresolvedPeople(event, names, 'bo')).toEqual(['ada']);
    const added: SystemEventDto = { type: 'members_added', actorId: 'oli', userIds: ['ada', 'bo', 'cy'] };
    expect(systemEventPeople(added)).toEqual(['oli', 'ada', 'bo', 'cy']);
    expect(unresolvedPeople(added, names, 'bo')).toEqual(['ada', 'cy']);
  });
});
