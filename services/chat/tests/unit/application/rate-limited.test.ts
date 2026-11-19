import { describe, expect, it } from 'vitest';
import {
  createRateLimiter,
  err,
  ErrorCode,
  fixedClock,
  ok,
  rateLimited,
  type RateCounter,
  type RateLimiter,
  type RateRules,
} from '@ott/kernel';
import { createGroup } from '@chat/application/create-group.js';
import { forwardMessage } from '@chat/application/forward-message.js';
import { searchMessages } from '@chat/application/browse-conversation.js';
import { CHAT_RATE_DEFAULTS, ChatRate } from '@chat/application/rate-rules.js';
import { sendMessage } from '@chat/application/send-message.js';
import { setReaction } from '@chat/application/set-reaction.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  FakeReactionRepository,
  groupChangePorts,
  systemMessages,
} from '@chat/tests/unit/fakes.js';

/**
 * E06, FR-11.1, D-148 — the limit is part of each use case, so it is proved on
 * each: message N+1 inside the window is refused with `RATE_LIMITED` and a
 * `retryAfterSec`, nothing is written, and a new window recovers. The limiter is
 * the real one over a fake counter and a fake clock; only the store is faked.
 */
const NOW = new Date('2026-01-01T00:00:10Z'); // 10 s into a minute window

const mapCounter = (): RateCounter => {
  const rows = new Map<string, number>();
  return {
    increment(key, windowStartMs) {
      const k = `${key}@${windowStartMs}`;
      rows.set(k, (rows.get(k) ?? 0) + 1);
      return Promise.resolve(ok(rows.get(k) as number));
    },
  };
};

const limiterWith = (rules: RateRules, clock = fixedClock(NOW)): RateLimiter =>
  createRateLimiter({ counter: mapCounter(), clock, rules });

/** Denies everything, and records that it was asked. */
const denyAll = (): RateLimiter & { asked: string[] } => {
  const asked: string[] = [];
  return {
    asked,
    take: (rule, subject) => {
      asked.push(`${rule}:${subject}`);
      return Promise.resolve(err(rateLimited('slow down', 7)));
    },
  };
};

/** A port that fails the test if the use case reaches past the limiter. */
const untouchable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: (_t, prop) => {
      throw new Error(`reached ${String(prop)} before the limiter refused`);
    },
  });

const group: Conversation = {
  id: 'convo-1',
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: 'Book club' },
  avatarUrl: null,
  ownerId: 'owner-1',
  createdAt: NOW,
  deletedAt: null,
};

const member = (userId: string): Membership => ({
  conversationId: 'convo-1',
  userId,
  role: { value: 'member' },
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
});

const expectRateLimited = (result: { ok: boolean; error?: unknown }, retryAfterSec: number): void => {
  expect(result.ok).toBe(false);
  expect(result.error).toMatchObject({ code: ErrorCode.RateLimited, detail: { retryAfterSec } });
};

describe('sendMessage — per-user limit', () => {
  const build = (limiter: RateLimiter) => ({
    conversations: new FakeConversationRepository([group]),
    memberships: new FakeMembershipRepository([member('member-1'), member('member-2')]),
    messages: new FakeMessageRepository(),
    limiter,
    clock: fixedClock(NOW),
  });
  const send = (ports: Parameters<typeof sendMessage>[0], clientMsgId: string, senderId = 'member-1') =>
    sendMessage(ports, { conversationId: 'convo-1', senderId, kind: 'text', body: 'hi', clientMsgId });

  it('allows exactly `limit` sends in the window, refuses the next, stores nothing for it', async () => {
    const ports = build(limiterWith({ [ChatRate.send]: { limit: 3, windowSec: 60 } }));
    for (const id of ['a', 'b', 'c']) expect((await send(ports, id)).ok).toBe(true);

    const refused = await send(ports, 'd');
    expectRateLimited(refused, 50); // 60 s window, 10 s in

    expect(ports.messages.all().map((m) => m.clientMsgId)).toEqual(['a', 'b', 'c']);
  });

  it('counts per sender, so one spammer does not limit the room', async () => {
    const ports = build(limiterWith({ [ChatRate.send]: { limit: 1, windowSec: 60 } }));
    expect((await send(ports, 'a', 'member-1')).ok).toBe(true);
    expect((await send(ports, 'b', 'member-1')).ok).toBe(false);
    expect((await send(ports, 'c', 'member-2')).ok).toBe(true);
  });

  it('recovers when the window rolls over — and the same clientMsgId then goes through (never lost)', async () => {
    let at = NOW;
    const limiter = limiterWith({ [ChatRate.send]: { limit: 1, windowSec: 60 } }, { now: () => at });
    const ports = build(limiter);
    expect((await send(ports, 'first')).ok).toBe(true);
    expect((await send(ports, 'queued')).ok).toBe(false);

    at = new Date('2026-01-01T00:01:00Z'); // the next window
    const retried = await send(ports, 'queued');
    expect(retried.ok && retried.value.clientMsgId).toBe('queued');
  });

  it('asks the limiter before it reads anything', async () => {
    const limiter = denyAll();
    const result = await sendMessage(
      {
        conversations: untouchable(),
        memberships: untouchable(),
        messages: untouchable(),
        limiter,
        clock: fixedClock(NOW),
      },
      { conversationId: 'convo-1', senderId: 'member-1', kind: 'text', body: 'hi', clientMsgId: 'x' },
    );
    expectRateLimited(result, 7);
    expect(limiter.asked).toEqual(['chat.send:member-1']);
  });

  it('with no limiter configured, nothing is limited', async () => {
    const { conversations, memberships, messages, clock } = build(limiterWith({}));
    const ports = { conversations, memberships, messages, clock };
    for (let i = 0; i < 5; i += 1) {
      expect((await send(ports, `m${i}`)).ok).toBe(true);
    }
  });
});

describe('forwardMessage — spends the send budget', () => {
  it('is refused before any read when over the limit', async () => {
    const limiter = denyAll();
    const result = await forwardMessage(
      {
        conversations: untouchable(),
        memberships: untouchable(),
        messages: untouchable(),
        limiter,
        clock: fixedClock(NOW),
      },
      {
        callerId: 'member-1',
        sourceConversationId: 'a',
        messageId: 'm',
        targetConversationId: 'b',
        clientMsgId: 'c',
      },
    );
    expectRateLimited(result, 7);
    expect(limiter.asked).toEqual(['chat.send:member-1']);
  });
});

describe('setReaction — per-user limit', () => {
  it('is refused before any read when over the limit', async () => {
    const limiter = denyAll();
    const result = await setReaction(
      {
        conversations: untouchable(),
        memberships: untouchable(),
        messages: untouchable(),
        reactions: new FakeReactionRepository(),
        limiter,
        clock: fixedClock(NOW),
      },
      { conversationId: 'convo-1', messageId: 'm', callerId: 'member-1', code: 'like' },
    );
    expectRateLimited(result, 7);
    expect(limiter.asked).toEqual(['chat.react:member-1']);
  });
});

describe('createGroup — per-user limit', () => {
  it('allows `limit` groups, refuses the next, and creates nothing for it', async () => {
    const ports = {
      ...groupChangePorts({}, NOW),
      limiter: limiterWith({ [ChatRate.createGroup]: { limit: 2, windowSec: 3600 } }),
    };
    expect((await createGroup(ports, { ownerId: 'owner-1', name: 'One' })).ok).toBe(true);
    expect((await createGroup(ports, { ownerId: 'owner-1', name: 'Two' })).ok).toBe(true);

    const third = await createGroup(ports, { ownerId: 'owner-1', name: 'Three' });
    expectRateLimited(third, 3590); // 1 h window, 10 s in
    // each created group writes one `group_created` system line; the refused one wrote none
    expect(systemMessages(ports.messages)).toHaveLength(2);
  });
});

describe('searchMessages — per-user limit', () => {
  it('is refused before membership is read when over the limit', async () => {
    const limiter = denyAll();
    const result = await searchMessages(
      { memberships: untouchable(), browse: untouchable(), limiter },
      { conversationId: 'convo-1', callerId: 'member-1', query: 'hello', beforeSeq: null, limit: 10 },
    );
    expectRateLimited(result, 7);
    expect(limiter.asked).toEqual(['chat.search:member-1']);
  });
});

describe('default rules', () => {
  it('are generous enough for normal use: no human sends 5 messages a second', () => {
    expect(CHAT_RATE_DEFAULTS[ChatRate.send]).toEqual({ limit: 300, windowSec: 60 });
    // the QA fixtures send up to 130 messages in a burst
    expect(CHAT_RATE_DEFAULTS[ChatRate.send]?.limit).toBeGreaterThan(130);
  });
});
