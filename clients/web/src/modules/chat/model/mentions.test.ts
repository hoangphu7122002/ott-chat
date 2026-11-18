import { describe, expect, it } from 'vitest';
import {
  activeMentionQuery,
  filterCandidates,
  fold,
  insertMention,
  mentionsUser,
  picksFrom,
  resolveMentions,
  segmentBody,
  type MentionCandidate,
} from './mentions';
import type { ChatMessage } from './types';

const AN: MentionCandidate = { userId: 'u-an', displayName: 'Nguyễn Hoàng An' };
const BINH: MentionCandidate = { userId: 'u-binh', displayName: 'Trần Thị Bình' };
const DUC: MentionCandidate = { userId: 'u-duc', displayName: 'Đức Anh' };
const ME: MentionCandidate = { userId: 'u-me', displayName: 'Phú' };
const ALL = [AN, BINH, DUC, ME];

describe('activeMentionQuery (the @ trigger)', () => {
  it('opens straight after an @ that starts the text', () => {
    expect(activeMentionQuery('@', 1)).toEqual({ start: 0, query: '' });
  });

  it('opens after an @ that follows a space, with what has been typed', () => {
    expect(activeMentionQuery('hi @bi', 6)).toEqual({ start: 3, query: 'bi' });
  });

  it('opens after an @ at the start of a new line', () => {
    expect(activeMentionQuery('hi\n@b', 5)).toEqual({ start: 3, query: 'b' });
  });

  it('allows spaces inside the query, because names have them', () => {
    expect(activeMentionQuery('@Nguyễn Hoàng', 13)).toEqual({ start: 0, query: 'Nguyễn Hoàng' });
  });

  it('only looks at text up to the caret', () => {
    expect(activeMentionQuery('hi @bi there', 6)).toEqual({ start: 3, query: 'bi' });
  });

  it('does not open for an @ inside a word, such as an email address', () => {
    expect(activeMentionQuery('mail a@b', 8)).toBeNull();
  });

  it('does not open for a lone @ followed by a space', () => {
    expect(activeMentionQuery('look @ this', 7)).toBeNull();
  });

  it('closes once the caret has left the @ line, or run on past a name', () => {
    expect(activeMentionQuery('@b\nmore', 7)).toBeNull();
    expect(activeMentionQuery(`@${'x'.repeat(31)}`, 32)).toBeNull();
  });

  it('is null when there is no @ before the caret', () => {
    expect(activeMentionQuery('hello', 5)).toBeNull();
    expect(activeMentionQuery('hello @', 3)).toBeNull();
  });
});

describe('fold', () => {
  it('drops accents, đ and case', () => {
    expect(fold('Đức Bình')).toBe('duc binh');
  });
});

describe('filterCandidates', () => {
  it('offers everyone but the caller for an empty query', () => {
    expect(filterCandidates(ALL, '', 'u-me').map((c) => c.userId)).toEqual(['u-duc', 'u-an', 'u-binh']);
  });

  it('matches without accents or case: "binh" finds Bình', () => {
    expect(filterCandidates(ALL, 'binh', 'u-me')).toEqual([BINH]);
  });

  it('matches đ as d', () => {
    expect(filterCandidates(ALL, 'duc', 'u-me')).toEqual([DUC]);
  });

  it('matches the start of any word, ranked after matches at the start of the name', () => {
    // "an" starts "An..." (Đức Anh's second word) and "Nguyễn Hoàng An"'s last word, not its first.
    const found = filterCandidates(ALL, 'an', 'u-me').map((c) => c.userId);
    expect(found).toEqual(expect.arrayContaining(['u-an', 'u-duc']));
    expect(found).toHaveLength(2);
  });

  it('puts a name-first match ahead of a mid-name one', () => {
    const ann = { userId: 'u-ann', displayName: 'Anna Lee' };
    expect(filterCandidates([AN, ann], 'an', null).map((c) => c.userId)).toEqual(['u-ann', 'u-an']);
  });

  it('never offers the caller', () => {
    expect(filterCandidates(ALL, 'ph', 'u-me')).toEqual([]);
  });

  it('caps the list', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ userId: `u${i}`, displayName: `Member ${i}` }));
    expect(filterCandidates(many, '', null, 5)).toHaveLength(5);
  });
});

describe('insertMention', () => {
  it('replaces the half-typed query with the full name and a trailing space', () => {
    const query = activeMentionQuery('hi @bi', 6);
    if (query === null) throw new Error('expected a query');

    const result = insertMention('hi @bi', 6, query, BINH);

    expect(result.text).toBe('hi @Trần Thị Bình ');
    expect(result.caret).toBe(result.text.length);
    expect(result.picked).toEqual({ userId: 'u-binh', name: 'Trần Thị Bình' });
  });

  it('keeps the text after the caret', () => {
    const query = activeMentionQuery('hi @b rest', 5);
    if (query === null) throw new Error('expected a query');

    const result = insertMention('hi @b rest', 5, query, BINH);

    expect(result.text).toBe('hi @Trần Thị Bình  rest');
    expect(result.caret).toBe('hi @Trần Thị Bình '.length);
  });
});

describe('resolveMentions', () => {
  it('ties each pick to its token in the final text', () => {
    const text = 'hi @Trần Thị Bình and @Đức Anh!';
    const picks = [
      { userId: 'u-binh', name: 'Trần Thị Bình' },
      { userId: 'u-duc', name: 'Đức Anh' },
    ];
    expect(resolveMentions(text, picks)).toEqual([
      { userId: 'u-binh', start: 3, length: 14 },
      { userId: 'u-duc', start: 22, length: 8 },
    ]);
    // The range really covers the token, which is what the server re-checks.
    expect(text.slice(3, 17)).toBe('@Trần Thị Bình');
  });

  it('drops a pick whose token was deleted or edited', () => {
    expect(resolveMentions('hi Trần', [{ userId: 'u-binh', name: 'Trần Thị Bình' }])).toEqual([]);
    expect(resolveMentions('hi @Trần Thị', [{ userId: 'u-binh', name: 'Trần Thị Bình' }])).toEqual([]);
  });

  it('is not fooled by a typed token that was never picked', () => {
    expect(resolveMentions('hi @Bình', [])).toEqual([]);
  });

  it('does not let @An claim the front of @Anh', () => {
    expect(resolveMentions('hi @Anh', [{ userId: 'u-an', name: 'An' }])).toEqual([]);
    expect(resolveMentions('hi @Anh and @An', [{ userId: 'u-an', name: 'An' }])).toEqual([
      { userId: 'u-an', start: 12, length: 3 },
    ]);
  });

  it('does not match an @ inside a word', () => {
    expect(resolveMentions('mail x@An', [{ userId: 'u-an', name: 'An' }])).toEqual([]);
  });

  it('gives two picks of the same person two tokens, left to right', () => {
    const picks = [
      { userId: 'u-an', name: 'An' },
      { userId: 'u-an', name: 'An' },
    ];
    expect(resolveMentions('@An and @An', picks)).toEqual([
      { userId: 'u-an', start: 0, length: 3 },
      { userId: 'u-an', start: 8, length: 3 },
    ]);
  });

  it('follows the text when words are typed before the token', () => {
    const picks = [{ userId: 'u-an', name: 'An' }];
    expect(resolveMentions('@An', picks)[0]?.start).toBe(0);
    expect(resolveMentions('well, @An', picks)[0]?.start).toBe(6);
  });
});

describe('picksFrom', () => {
  it('turns stored ranges back into picks for an edit', () => {
    const body = 'hi @Bình!';
    expect(picksFrom(body, [{ userId: 'u-binh', start: 3, length: 5 }])).toEqual([
      { userId: 'u-binh', name: 'Bình' },
    ]);
  });

  it('skips a range that does not sit on an @', () => {
    expect(picksFrom('hi Bình', [{ userId: 'u', start: 3, length: 4 }])).toEqual([]);
  });

  it('round-trips with resolveMentions', () => {
    const body = 'cc @Bình and @Đức Anh';
    const stored = resolveMentions(body, [
      { userId: 'u-binh', name: 'Bình' },
      { userId: 'u-duc', name: 'Đức Anh' },
    ]);
    expect(resolveMentions(body, picksFrom(body, stored))).toEqual(stored);
  });
});

describe('segmentBody', () => {
  it('is the whole body as text when nobody is mentioned', () => {
    expect(segmentBody('hello', undefined)).toEqual([{ kind: 'text', text: 'hello' }]);
    expect(segmentBody('hello', [])).toEqual([{ kind: 'text', text: 'hello' }]);
  });

  it('cuts the body at each mention, in order', () => {
    expect(segmentBody('hi @Bình, ok?', [{ userId: 'u-binh', start: 3, length: 5 }])).toEqual([
      { kind: 'text', text: 'hi ' },
      { kind: 'mention', text: '@Bình', userId: 'u-binh' },
      { kind: 'text', text: ', ok?' },
    ]);
  });

  it('handles a mention at the very start and the very end', () => {
    expect(
      segmentBody('@An hi @Bình', [
        { userId: 'u-an', start: 0, length: 3 },
        { userId: 'u-binh', start: 7, length: 5 },
      ]),
    ).toEqual([
      { kind: 'mention', text: '@An', userId: 'u-an' },
      { kind: 'text', text: ' hi ' },
      { kind: 'mention', text: '@Bình', userId: 'u-binh' },
    ]);
  });

  it('never loses or repeats text when a range is bad: outside, overlapping, or not on an @', () => {
    const body = 'hi @An!';
    const segments = segmentBody(body, [
      { userId: 'a', start: 3, length: 3 },
      { userId: 'b', start: 4, length: 2 }, // overlaps the first
      { userId: 'c', start: 0, length: 2 }, // not on an @
      { userId: 'd', start: 5, length: 99 }, // runs past the end
    ]);
    expect(segments.map((s) => s.text).join('')).toBe(body);
    expect(segments.filter((s) => s.kind === 'mention')).toHaveLength(1);
  });
});

describe('mentionsUser', () => {
  const sent = (over: Partial<ChatMessage> = {}): ChatMessage =>
    ({
      status: 'sent',
      id: 'm1',
      conversationId: 'c1',
      senderId: 'u-an',
      senderDisplayName: 'An',
      kind: 'text',
      body: 'hi @Phú',
      clientMsgId: 'x',
      seq: 1,
      createdAt: '2026-11-18T10:00:00.000Z',
      mentions: [{ userId: 'u-me', start: 3, length: 4 }],
      ...over,
    }) as ChatMessage;

  it('is true for a standing message that names the user', () => {
    expect(mentionsUser(sent(), 'u-me')).toBe(true);
  });

  it('is false for someone else, for a retracted message, and for no user', () => {
    expect(mentionsUser(sent(), 'u-binh')).toBe(false);
    expect(
      mentionsUser(sent({ retractedAt: '2026-11-18T10:01:00.000Z' } as Partial<ChatMessage>), 'u-me'),
    ).toBe(false);
    expect(mentionsUser(sent(), null)).toBe(false);
  });
});
