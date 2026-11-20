import { describe, expect, it } from 'vitest';
import { createMemoryRateCounter, createRateLimiter, fixedClock, isOk } from '@ott/kernel';
import { setConversationPreferences } from '@chat/application/set-conversation-preferences.js';
import { CHAT_RATE_DEFAULTS } from '@chat/application/rate-rules.js';
import { MAX_PINNED_CONVERSATIONS } from '@chat/domain/conversation-preferences.js';
import {
  FakeConversationPreferenceRepository,
  FakeConversationRepository,
  FakeMembershipRepository,
} from '@chat/tests/unit/fakes.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';

const T0 = new Date('2026-01-01T00:00:00Z');
const T1 = new Date('2026-01-02T00:00:00Z');

const convo = (id: string): Conversation => ({
  id,
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: id },
  avatarUrl: null,
  ownerId: 'owner',
  createdAt: T0,
  deletedAt: null,
});

const membership = (conversationId: string, userId: string): Membership => ({
  conversationId,
  userId,
  role: { value: 'member' },
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
});

const setup = (conversationCount = 1) => {
  const ids = Array.from({ length: conversationCount }, (_, i) => `c-${i + 1}`);
  const conversations = new FakeConversationRepository(ids.map(convo));
  const memberships = new FakeMembershipRepository(ids.map((id) => membership(id, 'ann')));
  const preferences = new FakeConversationPreferenceRepository();
  const at = (now: Date) => ({ conversations, memberships, preferences, clock: fixedClock(now) });
  return { preferences, at };
};

describe('setConversationPreferences', () => {
  it('pins and mutes for the caller only', async () => {
    const { preferences, at } = setup();
    const result = await setConversationPreferences(at(T0), {
      conversationId: 'c-1',
      callerId: 'ann',
      pinned: true,
      muted: true,
    });
    expect(isOk(result)).toBe(true);
    expect(preferences.get('c-1', 'ann')).toMatchObject({ pinnedAt: T0, mutedAt: T0 });
    expect(preferences.get('c-1', 'bob')).toMatchObject({ pinnedAt: null, mutedAt: null });
  });

  it('keeps the first pin time when the same request arrives again', async () => {
    const { preferences, at } = setup();
    await setConversationPreferences(at(T0), { conversationId: 'c-1', callerId: 'ann', pinned: true });
    await setConversationPreferences(at(T1), { conversationId: 'c-1', callerId: 'ann', pinned: true });
    expect(preferences.get('c-1', 'ann').pinnedAt).toEqual(T0);
  });

  it('unpins and unmutes, and unpinning what is not pinned is success', async () => {
    const { preferences, at } = setup();
    const noop = await setConversationPreferences(at(T0), {
      conversationId: 'c-1',
      callerId: 'ann',
      pinned: false,
    });
    expect(isOk(noop)).toBe(true);

    await setConversationPreferences(at(T0), {
      conversationId: 'c-1',
      callerId: 'ann',
      pinned: true,
      muted: true,
    });
    await setConversationPreferences(at(T1), {
      conversationId: 'c-1',
      callerId: 'ann',
      pinned: false,
      muted: false,
    });
    expect(preferences.get('c-1', 'ann')).toMatchObject({ pinnedAt: null, mutedAt: null });
  });

  it('changing one leaves the other alone', async () => {
    const { preferences, at } = setup();
    await setConversationPreferences(at(T0), { conversationId: 'c-1', callerId: 'ann', pinned: true });
    await setConversationPreferences(at(T1), { conversationId: 'c-1', callerId: 'ann', muted: true });
    expect(preferences.get('c-1', 'ann')).toMatchObject({ pinnedAt: T0, mutedAt: T1 });
  });

  it('refuses a request that changes nothing', async () => {
    const { at } = setup();
    const result = await setConversationPreferences(at(T0), { conversationId: 'c-1', callerId: 'ann' });
    expect(!result.ok && result.error.code).toBe('INVALID');
  });

  it('refuses a non-member', async () => {
    const { at } = setup();
    const result = await setConversationPreferences(at(T0), {
      conversationId: 'c-1',
      callerId: 'stranger',
      pinned: true,
    });
    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
  });

  it('refuses an unknown conversation', async () => {
    const { at } = setup();
    const result = await setConversationPreferences(at(T0), {
      conversationId: 'nope',
      callerId: 'ann',
      pinned: true,
    });
    expect(!result.ok && result.error.code).toBe('NOT_FOUND');
  });

  it('answers 409 past the pin limit, but still lets an already-pinned one be re-pinned', async () => {
    const { at } = setup(MAX_PINNED_CONVERSATIONS + 1);
    for (let i = 1; i <= MAX_PINNED_CONVERSATIONS; i += 1) {
      const ok = await setConversationPreferences(at(T0), {
        conversationId: `c-${i}`,
        callerId: 'ann',
        pinned: true,
      });
      expect(isOk(ok)).toBe(true);
    }
    const over = await setConversationPreferences(at(T1), {
      conversationId: `c-${MAX_PINNED_CONVERSATIONS + 1}`,
      callerId: 'ann',
      pinned: true,
    });
    expect(!over.ok && over.error.code).toBe('CONFLICT');

    const again = await setConversationPreferences(at(T1), {
      conversationId: 'c-1',
      callerId: 'ann',
      pinned: true,
    });
    expect(isOk(again)).toBe(true);
  });

  describe('archive and mark-unread (FR-2.11, D-171)', () => {
    it('archives and flags for the caller only, and either alone is a valid request', async () => {
      const { preferences, at } = setup();
      const archived = await setConversationPreferences(at(T0), {
        conversationId: 'c-1',
        callerId: 'ann',
        archived: true,
      });
      expect(isOk(archived)).toBe(true);
      const flagged = await setConversationPreferences(at(T1), {
        conversationId: 'c-1',
        callerId: 'ann',
        markedUnread: true,
      });
      expect(isOk(flagged)).toBe(true);
      expect(preferences.get('c-1', 'ann')).toMatchObject({ archivedAt: T0, markedUnreadAt: T1 });
      expect(preferences.get('c-1', 'bob')).toMatchObject({ archivedAt: null, markedUnreadAt: null });
    });

    it('keeps the first archive time on a repeat, and unarchives / clears with false', async () => {
      const { preferences, at } = setup();
      await setConversationPreferences(at(T0), { conversationId: 'c-1', callerId: 'ann', archived: true });
      await setConversationPreferences(at(T1), { conversationId: 'c-1', callerId: 'ann', archived: true });
      expect(preferences.get('c-1', 'ann').archivedAt).toEqual(T0);
      await setConversationPreferences(at(T1), {
        conversationId: 'c-1',
        callerId: 'ann',
        archived: false,
        markedUnread: false,
      });
      expect(preferences.get('c-1', 'ann')).toMatchObject({ archivedAt: null, markedUnreadAt: null });
    });

    it('archiving drops the pin; pinning an archived conversation brings it back', async () => {
      const { preferences, at } = setup();
      await setConversationPreferences(at(T0), { conversationId: 'c-1', callerId: 'ann', pinned: true });
      await setConversationPreferences(at(T1), { conversationId: 'c-1', callerId: 'ann', archived: true });
      expect(preferences.get('c-1', 'ann')).toMatchObject({ pinnedAt: null, archivedAt: T1 });
      await setConversationPreferences(at(T1), { conversationId: 'c-1', callerId: 'ann', pinned: true });
      expect(preferences.get('c-1', 'ann')).toMatchObject({ pinnedAt: T1, archivedAt: null });
    });

    it('refuses a non-member', async () => {
      const { at } = setup();
      const result = await setConversationPreferences(at(T0), {
        conversationId: 'c-1',
        callerId: 'stranger',
        archived: true,
      });
      expect(!result.ok && result.error.code).toBe('FORBIDDEN');
    });

    it('is rate-limited per user under chat.preference', async () => {
      const { preferences, at } = setup();
      const limiter = createRateLimiter({
        counter: createMemoryRateCounter(),
        clock: fixedClock(T0),
        rules: { ...CHAT_RATE_DEFAULTS, 'chat.preference': { limit: 1, windowSec: 60 } },
      });
      const ports = { ...at(T0), limiter };
      const first = await setConversationPreferences(ports, {
        conversationId: 'c-1',
        callerId: 'ann',
        archived: true,
      });
      const second = await setConversationPreferences(ports, {
        conversationId: 'c-1',
        callerId: 'ann',
        markedUnread: true,
      });
      expect(isOk(first)).toBe(true);
      expect(second.ok).toBe(false);
      expect(preferences.get('c-1', 'ann').markedUnreadAt).toBeNull();
    });
  });
});
