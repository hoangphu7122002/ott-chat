import { describe, expect, it } from 'vitest';
import { eligiblePresenceFriends, MAX_PRESENCE_FRIENDS } from '@chat/domain/friend-presence.js';

const facts = (
  overrides: Partial<Parameters<typeof eligiblePresenceFriends>[0]> = {},
): Parameters<typeof eligiblePresenceFriends>[0] => ({
  userId: 'me',
  friendIds: ['an', 'binh', 'chi'],
  blockedIds: new Set(),
  hidingIds: new Set(),
  ...overrides,
});

// FR-3.10, D-181 — one list for "whom may I see" and "who may be told about me".
describe('eligiblePresenceFriends', () => {
  it('is every friend when nobody blocks and everybody shares', () => {
    expect(eligiblePresenceFriends(facts())).toEqual(['an', 'binh', 'chi']);
  });

  it('drops a friend the person blocked, and one who blocked the person (the adapter folds both directions into blockedIds)', () => {
    expect(eligiblePresenceFriends(facts({ blockedIds: new Set(['an', 'chi']) }))).toEqual(['binh']);
  });

  it('drops a friend who hides their last seen / online (they are offline to me, D-173)', () => {
    expect(eligiblePresenceFriends(facts({ hidingIds: new Set(['binh']) }))).toEqual(['an', 'chi']);
  });

  it('is empty when the person hides their own: reciprocal, they see nobody and nobody is told about them', () => {
    expect(eligiblePresenceFriends(facts({ hidingIds: new Set(['me']) }))).toEqual([]);
  });

  it('never lists the person themselves, and lists a friend once however many rows name them', () => {
    expect(eligiblePresenceFriends(facts({ friendIds: ['me', 'an', 'an', 'binh'] }))).toEqual(['an', 'binh']);
  });

  it('is capped, so a friend list cannot grow an event or a cache entry without bound', () => {
    const many = Array.from({ length: MAX_PRESENCE_FRIENDS + 50 }, (_, i) => `f${i}`);
    expect(eligiblePresenceFriends(facts({ friendIds: many }))).toHaveLength(MAX_PRESENCE_FRIENDS);
  });

  it('an unknown person (no friends) is an empty list, not an error', () => {
    expect(eligiblePresenceFriends(facts({ friendIds: [] }))).toEqual([]);
  });
});
