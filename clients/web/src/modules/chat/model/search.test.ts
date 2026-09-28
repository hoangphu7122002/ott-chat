import { describe, expect, it } from 'vitest';
import type { ConversationDto } from '@chat/contract/api/conversation';
import { filterConversations, foldForSearch } from './search';

const conversation = (over: Partial<ConversationDto> = {}): ConversationDto => ({
  id: 'c1',
  kind: 'direct',
  name: null,
  avatarUrl: null,
  ownerId: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  lastMessageAt: null,
  lastMessagePreview: null,
  lastMessageSenderId: null,
  lastMessageSenderDisplayName: null,
  unreadCount: 0,
  peerUserId: null,
  peerDisplayName: null,
  ...over,
});

describe('foldForSearch', () => {
  it('strips the tone and vowel marks a Vietnamese keyboard adds', () => {
    expect(foldForSearch('Chi Lê')).toBe('chi le');
    expect(foldForSearch('Nguyễn Hoàng Phú')).toBe('nguyen hoang phu');
    expect(foldForSearch('Bình Trần')).toBe('binh tran');
  });

  it('folds đ to d, which NFD alone does not — it is a letter, not a mark', () => {
    // The whole reason this is written down: `.normalize('NFD')` leaves U+0111
    // intact, so without the explicit map `do an` would never find `Đồ án`.
    expect(
      'Đồ án'
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase(),
    ).toBe('đo an');
    expect(foldForSearch('Đồ án')).toBe('do an');
  });

  it('leaves text with no diacritics alone apart from case', () => {
    expect(foldForSearch('Study Group 3')).toBe('study group 3');
  });
});

describe('filterConversations', () => {
  const chiLe = conversation({ id: 'chi', peerDisplayName: 'Chi Lê' });
  const homework = conversation({ id: 'hw', kind: 'group', name: 'Đồ án nhóm' });
  const binh = conversation({ id: 'binh', peerDisplayName: 'Bình Trần' });
  const all = [chiLe, homework, binh];

  it('returns the list itself when there is no query', () => {
    expect(filterConversations(all, '')).toBe(all);
    expect(filterConversations(all, '   ')).toBe(all);
  });

  it('finds Chi Lê from "chi le" — typed without diacritics', () => {
    expect(filterConversations(all, 'chi le').map((c) => c.id)).toEqual(['chi']);
  });

  it('finds Đồ án from "do an"', () => {
    expect(filterConversations(all, 'do an').map((c) => c.id)).toEqual(['hw']);
  });

  it('still finds a name typed with its diacritics', () => {
    expect(filterConversations(all, 'Bình').map((c) => c.id)).toEqual(['binh']);
  });

  it('matches the tokens in any order — a name here is two or three words', () => {
    const phu = conversation({ id: 'phu', peerDisplayName: 'Nguyễn Hoàng Phú' });
    expect(filterConversations([phu], 'phu nguyen').map((c) => c.id)).toEqual(['phu']);
  });

  it('requires every token, so an extra word narrows rather than widens', () => {
    expect(filterConversations(all, 'chi tran')).toEqual([]);
  });

  it('searches the preview line as well as the title', () => {
    const withPreview = conversation({
      id: 'p',
      peerDisplayName: 'An Nguyễn',
      lastMessagePreview: 'hẹn gặp ở thư viện',
    });
    expect(filterConversations([withPreview], 'thu vien').map((c) => c.id)).toEqual(['p']);
  });

  it("searches a group preview's sender name, because the row draws it", () => {
    const group = conversation({
      id: 'g',
      kind: 'group',
      name: 'Study group',
      lastMessageSenderDisplayName: 'Bình Trần',
      lastMessagePreview: 'ok',
    });
    expect(filterConversations([group], 'binh').map((c) => c.id)).toEqual(['g']);
  });

  it('never matches on this client’s own words for an absence', () => {
    const nameless = conversation({ id: 'n', kind: 'group', name: null });
    expect(filterConversations([nameless], 'unnamed')).toEqual([]);
    expect(filterConversations([nameless], 'unknown')).toEqual([]);
  });

  it('keeps the server’s order', () => {
    expect(filterConversations(all, 'n').map((c) => c.id)).toEqual(['hw', 'binh']);
  });
});
