import { describe, expect, it } from 'vitest';
import { hourOf } from '@analytics/domain/day.js';
import {
  diffMembers,
  membershipChangeOf,
  messageIncrements,
  reactionIncrements,
  type MessageFacts,
} from '@analytics/domain/message-facts.js';

const facts = (overrides: Partial<MessageFacts> = {}): MessageFacts => ({
  isReply: false,
  forwarded: false,
  mentionedUserIds: [],
  mediaBytes: 0,
  membership: null,
  ...overrides,
});

describe('hourOf', () => {
  it('is the UTC hour of the timestamp', () => {
    expect(hourOf('2026-09-25T00:00:00.000Z')).toBe(0);
    expect(hourOf('2026-09-25T17:59:59.999Z')).toBe(17);
    expect(hourOf('2026-09-25T23:00:00.000Z')).toBe(23);
  });

  it('reads an offset timestamp in UTC, not in its own zone', () => {
    expect(hourOf('2026-09-26T01:30:00.000+07:00')).toBe(18);
  });

  it('puts an unparseable timestamp in hour 0 instead of throwing', () => {
    expect(hourOf('not a time')).toBe(0);
  });
});

describe('messageIncrements', () => {
  it('a bare text message counts one message, one text, one hour bucket', () => {
    expect(messageIncrements('text', undefined, 9)).toEqual({
      messagesSent: 1,
      textCount: 1,
      imageCount: 0,
      videoCount: 0,
      documentCount: 0,
      audioCount: 0,
      pollCount: 0,
      reactionsGiven: 0,
      replyCount: 0,
      forwardCount: 0,
      mentionCount: 0,
      mediaBytes: 0,
      hour: 9,
    });
  });

  it('a reply, a forward and mentions each add to their own counter', () => {
    const add = messageIncrements(
      'text',
      facts({ isReply: true, forwarded: true, mentionedUserIds: ['a', 'b', 'c'] }),
      3,
    );
    expect(add).toMatchObject({ replyCount: 1, forwardCount: 1, mentionCount: 3, mediaBytes: 0 });
  });

  it('counts media bytes for a media kind', () => {
    expect(messageIncrements('video', facts({ mediaBytes: 5_000_000_000 }), 1)).toMatchObject({
      videoCount: 1,
      mediaBytes: 5_000_000_000,
    });
  });

  it('never counts bytes for text, nor a negative, fractional-garbage or non-finite size', () => {
    expect(messageIncrements('text', facts({ mediaBytes: 99 }), 1).mediaBytes).toBe(0);
    expect(messageIncrements('image', facts({ mediaBytes: -5 }), 1).mediaBytes).toBe(0);
    expect(messageIncrements('image', facts({ mediaBytes: Number.NaN }), 1).mediaBytes).toBe(0);
    expect(messageIncrements('image', facts({ mediaBytes: Number.POSITIVE_INFINITY }), 1).mediaBytes).toBe(0);
    expect(messageIncrements('image', facts({ mediaBytes: 10.9 }), 1).mediaBytes).toBe(10);
  });
});

describe('reactionIncrements', () => {
  it('is one reaction and no hour bucket (the buckets count messages sent)', () => {
    expect(reactionIncrements()).toMatchObject({ reactionsGiven: 1, messagesSent: 0, hour: null });
  });
});

describe('membershipChangeOf', () => {
  it('a created group counts its founders, or just the creator when the list is unknown', () => {
    expect(membershipChangeOf('group_created', 0, 4)).toEqual({ joined: 4, left: 0 });
    expect(membershipChangeOf('group_created', 0, undefined)).toEqual({ joined: 1, left: 0 });
  });

  it('members_added counts the people added; adding nobody changes nothing', () => {
    expect(membershipChangeOf('members_added', 3, 8)).toEqual({ joined: 3, left: 0 });
    expect(membershipChangeOf('members_added', 0, 8)).toBeNull();
  });

  it('a removal and a leave are one departure each', () => {
    expect(membershipChangeOf('member_removed', 0, 7)).toEqual({ joined: 0, left: 1 });
    expect(membershipChangeOf('member_left', 0, 7)).toEqual({ joined: 0, left: 1 });
    expect(membershipChangeOf('member_joined', 0, 7)).toEqual({ joined: 1, left: 0 });
  });

  it('a rename, a pin or an owner transfer changes nobody', () => {
    for (const type of [
      'renamed',
      'avatar_changed',
      'owner_transferred',
      'message_pinned',
      'message_unpinned',
    ]) {
      expect(membershipChangeOf(type, 0, 5)).toBeNull();
    }
  });
});

describe('diffMembers', () => {
  it('names who joined and who left, ignoring order', () => {
    expect(diffMembers(['a', 'b', 'c'], ['c', 'd', 'a'])).toEqual({ added: ['d'], removed: ['b'] });
  });

  it('an unchanged list changes nobody', () => {
    expect(diffMembers(['a', 'b'], ['b', 'a'])).toEqual({ added: [], removed: [] });
  });
});
