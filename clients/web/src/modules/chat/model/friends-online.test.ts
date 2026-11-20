import { describe, expect, it } from 'vitest';
import { applyPresenceFrame, onlineIdSet } from './friends-online';

describe('applyPresenceFrame', () => {
  it('adds a friend who came online, keeping the others', () => {
    expect(applyPresenceFrame({ online: ['a'] }, { userId: 'b', online: true })).toEqual({
      online: ['a', 'b'],
    });
  });

  it('removes a friend who went offline, keeping the others', () => {
    expect(applyPresenceFrame({ online: ['a', 'b'] }, { userId: 'a', online: false })).toEqual({
      online: ['b'],
    });
  });

  it('is idempotent: the same frame twice is the same list, by reference', () => {
    const online = { online: ['a'] };
    expect(applyPresenceFrame(online, { userId: 'a', online: true })).toBe(online);
    expect(applyPresenceFrame(online, { userId: 'z', online: false })).toBe(online);
  });

  it('does nothing when no list has been pulled yet — the first pull will include them', () => {
    expect(applyPresenceFrame(undefined, { userId: 'a', online: true })).toBeUndefined();
  });

  it('does not mutate the list it was given', () => {
    const online = Object.freeze({ online: Object.freeze(['a']) as readonly string[] });
    expect(() => applyPresenceFrame(online, { userId: 'b', online: true })).not.toThrow();
    expect(online.online).toEqual(['a']);
  });
});

describe('onlineIdSet', () => {
  it('is the ids as a set, and empty when nothing has been read', () => {
    expect(onlineIdSet({ online: ['a', 'b'] })).toEqual(new Set(['a', 'b']));
    expect(onlineIdSet(undefined).size).toBe(0);
  });
});
