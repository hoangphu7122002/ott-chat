import { describe, expect, it } from 'vitest';
import { parseDirectoryEvent } from '@chat/adapters/inbound/sqs/translate.js';

const profile = {
  type: 'ProfileChanged',
  eventId: 'e1',
  occurredAt: '2026-10-01T00:00:00.000Z',
  userId: 'u1',
  email: 'u1@example.test',
  displayName: 'An',
  avatarUrl: null,
  createdAt: '2026-09-01T00:00:00.000Z',
  deletedAt: null,
};
const admin = {
  type: 'AdminChanged',
  eventId: 'e2',
  occurredAt: '2026-10-01T00:00:00.000Z',
  userId: 'u1',
  email: 'u1@example.test',
  isAdmin: true,
};
const block = {
  type: 'BlockChanged',
  eventId: 'e3',
  occurredAt: '2026-10-01T00:00:00.000Z',
  blockerId: 'u1',
  blockedId: 'u2',
  deletedAt: null,
};

const friendship = {
  type: 'FriendshipChanged',
  eventId: 'e4',
  occurredAt: '2026-10-01T00:00:00.000Z',
  requestId: 'r1',
  fromUserId: 'u1',
  toUserId: 'u2',
  status: 'accepted',
  deletedAt: null,
};

describe('parseDirectoryEvent', () => {
  it.each([profile, admin, block, friendship])('parses a well-formed $type', (event) => {
    expect(parseDirectoryEvent(event)).toEqual({ ok: true, value: event });
  });

  it('a type chat does not consume is ignored, not an error (F-19)', () => {
    for (const type of ['MessageSent', 'ConversationChanged', 'SomethingNew']) {
      expect(parseDirectoryEvent({ type, whatever: 1 })).toEqual({ ok: true, value: 'ignored' });
    }
  });

  it('a directory event missing a field is an error', () => {
    const broken = { ...profile, displayName: undefined };
    expect(parseDirectoryEvent(broken).ok).toBe(false);
    expect(parseDirectoryEvent({ ...block, blockedId: 5 }).ok).toBe(false);
    expect(parseDirectoryEvent({ ...admin, isAdmin: 'yes' }).ok).toBe(false);
    expect(parseDirectoryEvent({ ...friendship, status: undefined }).ok).toBe(false);
  });

  it('something with no type at all is an error', () => {
    expect(parseDirectoryEvent({ hello: 'world' }).ok).toBe(false);
    expect(parseDirectoryEvent(null).ok).toBe(false);
  });
});
