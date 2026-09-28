import { describe, expect, it } from 'vitest';
import {
  AVATAR_COLORS,
  AVATAR_SHAPE_CLASS,
  avatarColor,
  groupAvatar,
  initialsOf,
  personAvatar,
} from './avatar';

const PEER = '019d0000-0000-7000-8000-00000000000a';
const OTHER_PEER = '019d0000-0000-7000-8000-00000000000b';

/** Relative luminance / contrast ratio, WCAG 2.1 §1.4.3. */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255);
  const linear = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
}

function contrastWithWhite(hex: string): number {
  return 1.05 / (luminance(hex) + 0.05);
}

describe('AVATAR_COLORS', () => {
  it('every tone clears WCAG AA for normal text against the white it carries', () => {
    // The initials are 11–16px, so this is 4.5:1 — not the 3:1 large-text
    // allowance. The palette these came from failed on three of seven and
    // nobody had measured it.
    for (const color of AVATAR_COLORS) {
      expect(contrastWithWhite(color), color).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('avatarColor', () => {
  it('is stable: the same seed is the same tone, every time', () => {
    expect(avatarColor(PEER)).toBe(avatarColor(PEER));
  });

  it('always answers with a tone from the one palette', () => {
    expect(AVATAR_COLORS).toContain(avatarColor(PEER));
    expect(AVATAR_COLORS).toContain(avatarColor(''));
  });

  it('spreads ids that differ only in their last characters across the palette', () => {
    // The defect the xor-fold exists for: UUIDv7s minted in one seeded batch
    // share every leading character. A weak mix gives them all one tone.
    const batch = Array.from(
      { length: 24 },
      (_, index) => `019d2222-2222-7222-8222-2222222222${index.toString(16).padStart(2, '0')}`,
    );
    const used = new Set(batch.map(avatarColor));
    expect(used.size).toBeGreaterThanOrEqual(5);
  });
});

describe('initialsOf', () => {
  it('takes the first and last word, not the first two', () => {
    // The whole of the "same person, different letters" half of the defect:
    // `MessageBubble` took the first two and made this woman NT on her own
    // messages while every other surface called her NL.
    expect(initialsOf('Nguyễn Thị Hoàng Phương Thảo Linh')).toBe('NL');
    expect(initialsOf('Nguyễn Hoàng Phú')).toBe('NP');
  });

  it('uppercases with the Vietnamese locale, so đ is Đ and not D', () => {
    expect(initialsOf('đặng văn')).toBe('ĐV');
  });

  it('gives one letter for a one-word name and ? for no name at all', () => {
    expect(initialsOf('An')).toBe('A');
    expect(initialsOf('   ')).toBe('?');
  });
});

describe('personAvatar', () => {
  it('seeds on the person, so one person is one colour wherever they are drawn', () => {
    const inTheList = personAvatar({ userId: PEER, displayName: 'Chi Lê' });
    const onTheirMessages = personAvatar({ userId: PEER, displayName: 'Chi Lê' });
    const inContacts = personAvatar({ userId: PEER, displayName: 'Chi Lê', avatarUrl: null });

    expect(inTheList.color).toBe(onTheirMessages.color);
    expect(inTheList.color).toBe(inContacts.color);
    expect(inTheList.initials).toBe('CL');
    expect(onTheirMessages.initials).toBe('CL');
    expect(inContacts.initials).toBe('CL');
  });

  it('is a different colour for a different person', () => {
    // Not a guarantee of the palette — two of seven tones collide by design —
    // but these two particular ids are the ones the screenshots are taken of.
    expect(personAvatar({ userId: PEER }).color).not.toBe(personAvatar({ userId: OTHER_PEER }).color);
  });

  it('is a circle', () => {
    expect(personAvatar({ userId: PEER }).shape).toBe('circle');
    expect(AVATAR_SHAPE_CLASS[personAvatar({ userId: PEER }).shape]).toBe('rounded-pill');
  });

  it('falls back to the silhouette rather than initialling the fallback wording', () => {
    const nameless = personAvatar({ userId: PEER, displayName: null });
    expect(nameless.initials).toBeNull();
    expect(nameless.glyph).toBe('person');
    // "Unknown user" would otherwise make every unnamed person in the app `UU`.
    expect(nameless.initials).not.toBe('UU');
  });

  it('treats an all-whitespace name as no name', () => {
    expect(personAvatar({ userId: PEER, displayName: '   ' }).initials).toBeNull();
  });

  it('carries a real picture when identity has one, and ignores an empty one', () => {
    expect(personAvatar({ userId: PEER, avatarUrl: 'https://cdn.example/a.png' }).imageUrl).toBe(
      'https://cdn.example/a.png',
    );
    expect(personAvatar({ userId: PEER, avatarUrl: '' }).imageUrl).toBeNull();
    expect(personAvatar({ userId: PEER, avatarUrl: null }).imageUrl).toBeNull();
  });

  it('keeps the initials beside a picture, because the renderer draws them underneath it', () => {
    // A broken or expired URL has to degrade to the fallback, never to the
    // browser's broken-image glyph — so the fallback is always computed.
    const withImage = personAvatar({
      userId: PEER,
      displayName: 'Chi Lê',
      avatarUrl: 'https://cdn.example/a.png',
    });
    expect(withImage.imageUrl).not.toBeNull();
    expect(withImage.initials).toBe('CL');
  });
});

describe('groupAvatar', () => {
  it('is a soft square, which is what replaced the word "group" in a row', () => {
    const group = groupAvatar({ conversationId: 'c-1', name: 'Nhóm lớp' });
    expect(group.shape).toBe('square');
    expect(AVATAR_SHAPE_CLASS[group.shape]).toBe('rounded-panel');
    expect(group.initials).toBe('NL');
  });

  it('seeds on the conversation — a group has no person to seed from', () => {
    expect(groupAvatar({ conversationId: 'c-1' }).color).toBe(avatarColor('c-1'));
  });

  it('gives an unnamed group the group silhouette, not the initials of "Unnamed group"', () => {
    const unnamed = groupAvatar({ conversationId: 'c-1', name: null });
    expect(unnamed.initials).toBeNull();
    expect(unnamed.glyph).toBe('group');
  });

  it('draws the group picture when FR-2.6 gave it one', () => {
    expect(groupAvatar({ conversationId: 'c-1', avatarUrl: 'https://cdn.example/g.png' }).imageUrl).toBe(
      'https://cdn.example/g.png',
    );
  });
});
