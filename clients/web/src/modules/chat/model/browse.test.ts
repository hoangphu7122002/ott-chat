import { describe, expect, it } from 'vitest';
import type { MessageDto } from '@chat/contract/api/message';
import {
  EMPTY_PAGED_LIST,
  allDone,
  appendPage,
  browseDate,
  browseDateTime,
  extractLinks,
  highlightRanges,
  highlightSegments,
  mergedVisible,
  nextCursor,
  nextStreamToFetch,
  planJump,
  searchableQuery,
} from './browse';
import type { PagedList } from './browse';
import type { ChatMessage } from './types';

function dto(seq: number, kind: MessageDto['kind'] = 'text'): MessageDto {
  return {
    id: `m${seq}`,
    conversationId: 'c1',
    senderId: 'u1',
    senderDisplayName: null,
    kind,
    body: '',
    clientMsgId: `k${seq}`,
    seq,
    createdAt: '2026-09-28T08:00:00.000Z',
  };
}

function sent(seq: number): ChatMessage {
  return { ...dto(seq), status: 'sent' };
}

function marked(text: string, query: string): string {
  return highlightSegments(text, query)
    .map((segment) => (segment.match ? `[${segment.text}]` : segment.text))
    .join('');
}

describe('searchableQuery', () => {
  it('sends nothing for an empty or whitespace-only query', () => {
    expect(searchableQuery('')).toBeNull();
    expect(searchableQuery('   ')).toBeNull();
  });

  it('trims, and accepts one character', () => {
    expect(searchableQuery('  a ')).toBe('a');
  });

  it('refuses over 100 characters after trimming, as the server would with a 400', () => {
    expect(searchableQuery(` ${'x'.repeat(100)} `)).toBe('x'.repeat(100));
    expect(searchableQuery('x'.repeat(101))).toBeNull();
  });
});

describe('highlightRanges — accent-insensitive, word-prefix, in original indices', () => {
  it('"tran" highlights "Trần"', () => {
    expect(marked('Gặp Trần Bình nhé', 'tran')).toBe('Gặp [Trần] Bình nhé');
  });

  it('"do an" highlights both words of "Đồ án"', () => {
    expect(marked('Nộp Đồ án hôm nay', 'do an')).toBe('Nộp [Đồ] [án] hôm nay');
  });

  it('matches the start of a word only, like the server prefix query', () => {
    expect(marked('ban bàn tổ chức', 'an')).toBe('ban bàn tổ chức');
    expect(marked('ban bàn', 'ba')).toBe('[ba]n [bà]n');
  });

  it('carries a decomposed accent with its letter', () => {
    const decomposed = 'Trần'; // "Trần" as base letters + combining marks
    expect(highlightRanges(decomposed, 'tran')).toEqual([{ start: 0, end: decomposed.length }]);
  });

  it('merges overlapping terms and highlights every occurrence', () => {
    expect(marked('trần trần', 'tr tran')).toBe('[trần] [trần]');
  });

  it('highlights nothing for a punctuation-only query', () => {
    expect(highlightRanges('a.b', '...')).toEqual([]);
    expect(highlightSegments('a.b', '...')).toEqual([{ text: 'a.b', match: false }]);
  });
});

describe('paging cursor', () => {
  it('asks for the newest page first, then the cursor, then nothing', () => {
    expect(nextCursor(EMPTY_PAGED_LIST)).toBeNull();
    const one = appendPage(EMPTY_PAGED_LIST, null, { items: [dto(9), dto(8)], nextBeforeSeq: 8 });
    expect(nextCursor(one)).toBe(8);
    const two = appendPage(one, 8, { items: [dto(3)], nextBeforeSeq: null });
    expect(nextCursor(two)).toBeUndefined();
    expect(two.items.map((m) => m.seq)).toEqual([9, 8, 3]);
  });

  it('an empty first page is done, not "not fetched yet"', () => {
    const empty = appendPage(EMPTY_PAGED_LIST, null, { items: [], nextBeforeSeq: null });
    expect(nextCursor(empty)).toBeUndefined();
    expect(allDone([empty])).toBe(true);
  });

  it('drops a stale page answering a cursor the list has moved past', () => {
    const one = appendPage(EMPTY_PAGED_LIST, null, { items: [dto(9)], nextBeforeSeq: 9 });
    // the first page again, arriving late
    expect(appendPage(one, null, { items: [dto(9)], nextBeforeSeq: 9 })).toBe(one);
  });

  it('never keeps the same message twice', () => {
    const one = appendPage(EMPTY_PAGED_LIST, null, { items: [dto(9), dto(8)], nextBeforeSeq: 8 });
    const two = appendPage(one, 8, { items: [dto(8), dto(7)], nextBeforeSeq: null });
    expect(two.items.map((m) => m.seq)).toEqual([9, 8, 7]);
  });
});

describe('Photos/Videos — two kinds merged into one grid', () => {
  const images: PagedList = { items: [dto(90, 'image'), dto(50, 'image')], nextBeforeSeq: 50, fetched: true };
  const videos: PagedList = { items: [dto(80, 'video')], nextBeforeSeq: 80, fetched: true };

  it('shows only what no unfetched item could precede', () => {
    // videos may still hold 79..51, so image 50 waits
    expect(mergedVisible([images, videos]).map((m) => m.seq)).toEqual([90, 80]);
  });

  it('shows nothing while one stream has not answered at all', () => {
    expect(mergedVisible([images, EMPTY_PAGED_LIST])).toEqual([]);
  });

  it('an exhausted stream does not hold the other back', () => {
    const doneVideos: PagedList = { ...videos, nextBeforeSeq: null };
    expect(mergedVisible([images, doneVideos]).map((m) => m.seq)).toEqual([90, 80, 50]);
  });

  it('fetches the stream whose next page is newest, an unfetched one first', () => {
    expect(nextStreamToFetch([images, EMPTY_PAGED_LIST])).toBe(1);
    expect(nextStreamToFetch([images, videos])).toBe(1);
    expect(
      nextStreamToFetch([
        { ...images, nextBeforeSeq: null },
        { ...videos, nextBeforeSeq: null },
      ]),
    ).toBe(-1);
  });
});

describe('planJump — loaded vs fetch-around', () => {
  it('scrolls when the target is already in the store', () => {
    expect(planJump([sent(40), sent(41)], 40, 41)).toEqual({ kind: 'present' });
  });

  it('fetches the page before the oldest loaded when the target is older', () => {
    expect(planJump([sent(40), sent(41)], 40, 12)).toEqual({ kind: 'fetch', beforeSeq: 40 });
  });

  it('gives up when no older history is left', () => {
    expect(planJump([sent(40)], null, 12)).toEqual({ kind: 'unreachable' });
  });

  it('gives up when the target falls inside loaded history and is not there', () => {
    expect(planJump([sent(40), sent(45)], 40, 42)).toEqual({ kind: 'unreachable' });
  });

  it('ignores pending messages, which have no seq', () => {
    const pending: ChatMessage = {
      status: 'sending',
      clientMsgId: 'x',
      conversationId: 'c1',
      senderId: 'u1',
      kind: 'text',
      body: 'hi',
      createdAt: '2026-09-28T08:00:00.000Z',
    };
    expect(planJump([pending], 30, 12)).toEqual({ kind: 'fetch', beforeSeq: 30 });
  });
});

describe('browseDateTime', () => {
  it('shows full date and 24h time in both locales', () => {
    const iso = new Date(2026, 10, 19, 14, 30).toISOString();
    expect(browseDateTime(iso, 'vi-VN')).toBe('19/11/2026 14:30');
    expect(browseDateTime(iso, 'en-US')).toBe('19/11/2026 14:30');
  });
  it('is empty for garbage', () => {
    expect(browseDateTime('nope', 'vi-VN')).toBe('');
  });
});

describe('browseDate', () => {
  const now = new Date(2026, 8, 28);
  it('drops the year inside the current year', () => {
    expect(browseDate(new Date(2026, 8, 3, 10).toISOString(), now)).toBe('03/09');
  });
  it('keeps it before', () => {
    expect(browseDate(new Date(2024, 11, 31, 10).toISOString(), now)).toBe('31/12/2024');
  });
  it('is empty for garbage', () => {
    expect(browseDate('nope', now)).toBe('');
  });
});

describe('extractLinks (FR-5.15)', () => {
  it('pulls every http(s) URL out of a body, trimming trailing punctuation', () => {
    expect(extractLinks('see https://example.com/a, and (http://b.example/x?y=1).')).toEqual([
      'https://example.com/a',
      'http://b.example/x?y=1',
    ]);
  });

  it('finds nothing in a body without a scheme, and never returns a bare scheme', () => {
    expect(extractLinks('example.com only')).toEqual([]);
    expect(extractLinks('https://')).toEqual([]);
  });
});
