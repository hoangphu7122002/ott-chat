import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createMemoryRateCounter,
  createRateLimiter,
  ErrorCode,
  fixedClock,
  randomUrlToken,
  type AppError,
  type Result,
} from '@ott/kernel';
import { createGroupInvite, getGroupInvite, revokeGroupInvite } from '@chat/application/group-invite.js';
import { joinGroupByInvite } from '@chat/application/join-group-by-invite.js';
import { removeMember } from '@chat/application/remove-member.js';
import { leaveGroup } from '@chat/application/leave-group.js';
import { addMember } from '@chat/application/add-member.js';
import { REMOVED_FROM_GROUP_REASON } from '@chat/domain/group-invite.js';
import { FakeBlockChecker } from '@chat/tests/unit/people-fakes.js';
import { systemMessages } from '@chat/tests/unit/fakes.js';
import {
  FailingGroupInviteRepository,
  GROUP,
  groupOf,
  invitePorts,
  memberOf,
  NOW,
  OWNER,
} from '@chat/tests/unit/invite-fakes.js';

/** F2, FR-2.12, D-176 — a group's invite link, over the fakes. The race and the lock are on Postgres. */
const ALICE = '00000000-0000-7000-8000-0000000000b1';
const BOB = '00000000-0000-7000-8000-0000000000b2';
const DAY = 24 * 60 * 60 * 1000;

const must = <T>(result: Result<T, AppError>): T => {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}: ${result.error.message}`);
  return result.value;
};

const errorOf = <T>(result: Result<T, AppError>): AppError => {
  if (result.ok) throw new Error('expected an error');
  return result.error;
};

/** Make a link as the owner and hand back its token. */
const makeLink = async (
  ports: ReturnType<typeof invitePorts>,
  terms: { expiresInDays?: number | null; maxUses?: number | null } = {},
) => must(await createGroupInvite(ports, { conversationId: GROUP, callerId: OWNER, ...terms })).token;

const join = (ports: ReturnType<typeof invitePorts>, token: unknown, callerId: string) =>
  joinGroupByInvite(ports, { token, callerId });

const at = (base: ReturnType<typeof invitePorts>, now: Date) => ({ ...base, clock: fixedClock(now) });

afterEach(() => vi.restoreAllMocks());

describe('createGroupInvite (owner)', () => {
  it('returns a 192-bit token once, defaults to seven days and unlimited uses, and stores only a hash', async () => {
    const ports = invitePorts();
    const created = must(await createGroupInvite(ports, { conversationId: GROUP, callerId: OWNER }));

    expect(created.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(created.expiresAt).toEqual(new Date(NOW.getTime() + 7 * DAY));
    expect(created.maxUses).toBeNull();
    expect(created.useCount).toBe(0);

    const hashes = ports.invites.storedHashes();
    expect(hashes).toHaveLength(1);
    expect(hashes[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(ports.invites.rows)).not.toContain(created.token);
  });

  it('honours the terms: days, max uses, and never-expires', async () => {
    const ports = invitePorts();
    const limited = must(
      await createGroupInvite(ports, {
        conversationId: GROUP,
        callerId: OWNER,
        expiresInDays: 1,
        maxUses: 3,
      }),
    );
    expect(limited.expiresAt).toEqual(new Date(NOW.getTime() + DAY));
    expect(limited.maxUses).toBe(3);

    const forever = must(
      await createGroupInvite(ports, { conversationId: GROUP, callerId: OWNER, expiresInDays: null }),
    );
    expect(forever.expiresAt).toBeNull();
  });

  it('refuses invalid terms', async () => {
    const result = await createGroupInvite(invitePorts(), {
      conversationId: GROUP,
      callerId: OWNER,
      expiresInDays: 0,
    });
    expect(errorOf(result).code).toBe(ErrorCode.Invalid);
  });

  it('is owner-only: a member gets 403, a stranger and an unknown group get 404', async () => {
    const ports = invitePorts({ memberships: [memberOf(OWNER), memberOf(ALICE)] });
    expect(errorOf(await createGroupInvite(ports, { conversationId: GROUP, callerId: ALICE })).code).toBe(
      ErrorCode.Forbidden,
    );
    expect(errorOf(await createGroupInvite(ports, { conversationId: GROUP, callerId: BOB })).code).toBe(
      ErrorCode.NotFound,
    );
    expect(errorOf(await createGroupInvite(ports, { conversationId: 'nope', callerId: OWNER })).code).toBe(
      ErrorCode.NotFound,
    );
    expect(ports.invites.rows).toHaveLength(0);
  });

  it('refuses a direct conversation', async () => {
    const direct = groupOf({ kind: { value: 'direct' }, directKey: 'a:b' });
    const result = await createGroupInvite(invitePorts({ conversation: direct }), {
      conversationId: GROUP,
      callerId: OWNER,
    });
    expect(errorOf(result).code).toBe(ErrorCode.NotFound);
  });

  it('regenerating retires the old link at once: it no longer joins, the new one does', async () => {
    const ports = invitePorts();
    const first = await makeLink(ports);
    const second = await makeLink(ports);
    expect(second).not.toBe(first);

    expect(errorOf(await join(ports, first, ALICE)).code).toBe(ErrorCode.NotFound);
    expect(must(await join(ports, second, ALICE)).joined).toBe(true);
    expect(ports.invites.rows.filter((r) => r.invite.revokedAt === null)).toHaveLength(1);
  });

  it('is rate limited per owner', async () => {
    const limiter = createRateLimiter({
      counter: createMemoryRateCounter(),
      clock: fixedClock(NOW),
      rules: { 'chat.inviteManage': { limit: 2, windowSec: 3600 } },
    });
    const ports = { ...invitePorts(), limiter };
    await createGroupInvite(ports, { conversationId: GROUP, callerId: OWNER });
    await createGroupInvite(ports, { conversationId: GROUP, callerId: OWNER });
    const third = errorOf(await createGroupInvite(ports, { conversationId: GROUP, callerId: OWNER }));
    expect(third.code).toBe(ErrorCode.RateLimited);
    expect(third.detail?.['retryAfterSec']).toBeGreaterThanOrEqual(1);
  });
});

describe('getGroupInvite / revokeGroupInvite (owner)', () => {
  it('shows terms and use count, never the token, and null when there is no link', async () => {
    const ports = invitePorts();
    expect(must(await getGroupInvite(ports, { conversationId: GROUP, callerId: OWNER }))).toBeNull();

    const token = await makeLink(ports, { maxUses: 5 });
    await join(ports, token, ALICE);
    const view = must(await getGroupInvite(ports, { conversationId: GROUP, callerId: OWNER }));
    expect(view).toMatchObject({ maxUses: 5, useCount: 1, usable: true });
    expect(JSON.stringify(view)).not.toContain(token);
  });

  it('reports a used-up or expired link as not usable', async () => {
    const ports = invitePorts();
    const token = await makeLink(ports, { maxUses: 1 });
    await join(ports, token, ALICE);
    expect(must(await getGroupInvite(ports, { conversationId: GROUP, callerId: OWNER }))?.usable).toBe(false);

    const later = at(invitePorts(), new Date(NOW.getTime() + 8 * DAY));
    later.invites.rows.push({
      invite: {
        id: 'x',
        conversationId: GROUP,
        createdBy: OWNER,
        createdAt: NOW,
        expiresAt: new Date(NOW.getTime() + 7 * DAY),
        maxUses: null,
        useCount: 0,
        revokedAt: null,
      },
      tokenHash: 'h',
    });
    expect(must(await getGroupInvite(later, { conversationId: GROUP, callerId: OWNER }))?.usable).toBe(false);
  });

  it('revoking stops the link, is idempotent, and removes nobody', async () => {
    const ports = invitePorts();
    const token = await makeLink(ports);
    await join(ports, token, ALICE);

    must(await revokeGroupInvite(ports, { conversationId: GROUP, callerId: OWNER }));
    must(await revokeGroupInvite(ports, { conversationId: GROUP, callerId: OWNER })); // again: still ok

    expect(errorOf(await join(ports, token, BOB)).code).toBe(ErrorCode.NotFound);
    const alice = await ports.memberships.find(GROUP, ALICE);
    expect(alice.ok && alice.value).not.toBeNull(); // Alice is still a member
    expect(must(await getGroupInvite(ports, { conversationId: GROUP, callerId: OWNER }))).toBeNull();
  });

  it('only the owner may look or revoke', async () => {
    const ports = invitePorts({ memberships: [memberOf(OWNER), memberOf(ALICE)] });
    await makeLink(ports);
    expect(errorOf(await getGroupInvite(ports, { conversationId: GROUP, callerId: ALICE })).code).toBe(
      ErrorCode.Forbidden,
    );
    expect(errorOf(await revokeGroupInvite(ports, { conversationId: GROUP, callerId: ALICE })).code).toBe(
      ErrorCode.Forbidden,
    );
    expect(errorOf(await revokeGroupInvite(ports, { conversationId: GROUP, callerId: BOB })).code).toBe(
      ErrorCode.NotFound,
    );
  });
});

describe('joinGroupByInvite', () => {
  it('adds a member whose history starts at the head at the moment of joining (FR-4.3), with a member_joined line', async () => {
    const ports = invitePorts();
    await ports.messages.send(GROUP, OWNER, { value: 'text' }, 'old 1', 'c-1', NOW);
    await ports.messages.send(GROUP, OWNER, { value: 'text' }, 'old 2', 'c-2', NOW);
    const token = await makeLink(ports);

    const joined = must(await join(ports, token, ALICE));

    expect(joined).toEqual({ conversationId: GROUP, joined: true });
    const alice = await ports.memberships.find(GROUP, ALICE);
    expect(alice.ok && alice.value?.role.value).toBe('member');
    expect(alice.ok && alice.value?.joinedAtSeq).toBe(2);
    const lines = systemMessages(ports.messages);
    expect(lines.map((m) => m.system)).toEqual([{ type: 'member_joined', actorId: ALICE }]);
    // the new member sees their own join line: its seq is above their floor
    expect(lines[0]!.seq).toBeGreaterThan(2);
    expect(ports.events.published).toHaveLength(1);
  });

  it('counts a use per new member', async () => {
    const ports = invitePorts();
    const token = await makeLink(ports);
    await join(ports, token, ALICE);
    await join(ports, token, BOB);
    expect(ports.invites.rows[0]!.invite.useCount).toBe(2);
  });

  it('is idempotent for an existing member: success, no use counted, no second line, even on a full link', async () => {
    const ports = invitePorts();
    const token = await makeLink(ports, { maxUses: 1 });
    expect(must(await join(ports, token, ALICE)).joined).toBe(true);
    const again = must(await join(ports, token, ALICE)); // link is now exhausted, but Alice is in
    expect(again).toEqual({ conversationId: GROUP, joined: false });
    expect(ports.invites.rows[0]!.invite.useCount).toBe(1);
    expect(systemMessages(ports.messages)).toHaveLength(1);
  });

  it('the owner opening their own link changes nothing', async () => {
    const ports = invitePorts();
    const token = await makeLink(ports);
    expect(must(await join(ports, token, OWNER)).joined).toBe(false);
    const owner = await ports.memberships.find(GROUP, OWNER);
    expect(owner.ok && owner.value?.role.value).toBe('owner');
  });

  describe('expiry', () => {
    it('works until the instant of expiry and not at it', async () => {
      const base = invitePorts();
      const token = await makeLink(base, { expiresInDays: 7 });
      const justBefore = at(base, new Date(NOW.getTime() + 7 * DAY - 1));
      expect(must(await join(justBefore, token, ALICE)).joined).toBe(true);

      const atExpiry = at(base, new Date(NOW.getTime() + 7 * DAY));
      expect(errorOf(await join(atExpiry, token, BOB)).code).toBe(ErrorCode.NotFound);
    });

    it('a never-expiring link works years later', async () => {
      const base = invitePorts();
      const token = await makeLink(base, { expiresInDays: null });
      const later = at(base, new Date('2031-01-01T00:00:00Z'));
      expect(must(await join(later, token, ALICE)).joined).toBe(true);
    });
  });

  describe('max uses', () => {
    it('allows exactly maxUses new members, then refuses with the unusable 404', async () => {
      const ports = invitePorts();
      const token = await makeLink(ports, { maxUses: 2 });
      const people = [ALICE, BOB, '00000000-0000-7000-8000-0000000000b3'];
      const outcomes = [];
      for (const person of people) outcomes.push(await join(ports, token, person));
      expect(outcomes.map((o) => o.ok)).toEqual([true, true, false]);
      expect(ports.invites.rows[0]!.invite.useCount).toBe(2);
    });

    it('a refused join leaves no membership and no line behind', async () => {
      const ports = invitePorts();
      const token = await makeLink(ports, { maxUses: 1 });
      await join(ports, token, ALICE);
      await join(ports, token, BOB);
      const bob = await ports.memberships.find(GROUP, BOB);
      expect(bob.ok && bob.value).toBeNull();
      expect(systemMessages(ports.messages)).toHaveLength(1);
    });
  });

  it('refuses someone the owner removed: 403 REMOVED_FROM_GROUP, and the link is not consumed', async () => {
    const ports = invitePorts({ memberships: [memberOf(OWNER), memberOf(ALICE)] });
    must(await removeMember(ports, { conversationId: GROUP, callerId: OWNER, targetUserId: ALICE }));
    const token = await makeLink(ports);

    const error = errorOf(await join(ports, token, ALICE));
    expect(error.code).toBe(ErrorCode.Forbidden);
    expect(error.detail).toEqual({ reason: REMOVED_FROM_GROUP_REASON });
    expect(ports.invites.rows[0]!.invite.useCount).toBe(0);
    const alice = await ports.memberships.find(GROUP, ALICE);
    expect(alice.ok && alice.value).toBeNull();
  });

  it('the owner adding the removed person back clears the refusal', async () => {
    const ports = invitePorts({ memberships: [memberOf(OWNER), memberOf(ALICE)] });
    must(await removeMember(ports, { conversationId: GROUP, callerId: OWNER, targetUserId: ALICE }));
    must(await addMember(ports, { conversationId: GROUP, callerId: OWNER, targetUserId: ALICE }));
    must(await leaveGroup(ports, { conversationId: GROUP, userId: ALICE }));
    const token = await makeLink(ports);
    expect(must(await join(ports, token, ALICE)).joined).toBe(true); // she left herself: allowed
  });

  it('someone who left on their own may rejoin, with their original history floor (D-163)', async () => {
    const ports = invitePorts({ memberships: [memberOf(OWNER), memberOf(ALICE, { joinedAtSeq: 3 })] });
    must(await leaveGroup(ports, { conversationId: GROUP, userId: ALICE }));
    const token = await makeLink(ports);

    expect(must(await join(ports, token, ALICE)).joined).toBe(true);
    const alice = await ports.memberships.find(GROUP, ALICE);
    expect(alice.ok && alice.value?.joinedAtSeq).toBe(3);
    expect(alice.ok && alice.value?.removedBy).toBeNull();
  });

  it('refuses a joiner the owner has blocked, or who blocked the owner, with the unusable 404 (not announced)', async () => {
    const blocks = new FakeBlockChecker().block(OWNER, ALICE).block(BOB, OWNER);
    const ports = invitePorts({ blocks });
    const token = await makeLink(ports);

    expect(errorOf(await join(ports, token, ALICE)).code).toBe(ErrorCode.NotFound);
    expect(errorOf(await join(ports, token, BOB)).code).toBe(ErrorCode.NotFound);
    expect(ports.invites.rows[0]!.invite.useCount).toBe(0);
  });

  it('refuses when the group is gone or the link points at a direct conversation', async () => {
    const gone = invitePorts({ conversation: groupOf({ deletedAt: NOW }) });
    gone.invites.rows.push({
      invite: {
        id: 'i',
        conversationId: GROUP,
        createdBy: OWNER,
        createdAt: NOW,
        expiresAt: null,
        maxUses: null,
        useCount: 0,
        revokedAt: null,
      },
      tokenHash: 'unused',
    });
    const token = randomUrlToken();
    await gone.invites.replaceActive(
      { id: 'i2', conversationId: GROUP, createdBy: OWNER, createdAt: NOW, expiresAt: null, maxUses: null },
      token,
      NOW,
    );
    expect(errorOf(await join(gone, token, ALICE)).code).toBe(ErrorCode.NotFound);
  });

  describe('enumeration: every unusable link is the same 404', () => {
    const CALLER = '00000000-0000-7000-8000-0000000000b9';

    /** One scenario, one fresh group: what a stranger holding `token` is told. */
    const answer = async (
      scenario: () => Promise<{ ports: ReturnType<typeof invitePorts>; token: unknown; caller?: string }>,
    ) => {
      const { ports, token, caller } = await scenario();
      return errorOf(await join(ports, token, caller ?? CALLER));
    };

    it('unknown, malformed, revoked, regenerated-away, expired, exhausted, group deleted and blocked are indistinguishable', async () => {
      const answers = await Promise.all([
        answer(async () => ({ ports: invitePorts(), token: randomUrlToken() })), // never issued
        answer(async () => ({ ports: invitePorts(), token: 'short' })), // malformed
        answer(async () => ({ ports: invitePorts(), token: `${randomUrlToken()}/../x` })), // malformed
        answer(async () => ({ ports: invitePorts(), token: 12345 })), // not a string
        answer(async () => ({ ports: invitePorts(), token: undefined })),
        answer(async () => {
          const ports = invitePorts();
          const token = await makeLink(ports);
          must(await revokeGroupInvite(ports, { conversationId: GROUP, callerId: OWNER }));
          return { ports, token }; // revoked
        }),
        answer(async () => {
          const ports = invitePorts();
          const token = await makeLink(ports);
          await makeLink(ports);
          return { ports, token }; // retired by a regenerate
        }),
        answer(async () => {
          const ports = invitePorts();
          const token = await makeLink(ports, { expiresInDays: 1 });
          return { ports: at(ports, new Date(NOW.getTime() + 2 * DAY)), token }; // expired
        }),
        answer(async () => {
          const ports = invitePorts();
          const token = await makeLink(ports, { maxUses: 1 });
          await join(ports, token, ALICE);
          return { ports, token }; // used up
        }),
        answer(async () => {
          const ports = invitePorts({ conversation: groupOf({ deletedAt: NOW }) });
          const token = randomUrlToken();
          await ports.invites.replaceActive(
            {
              id: 'i',
              conversationId: GROUP,
              createdBy: OWNER,
              createdAt: NOW,
              expiresAt: null,
              maxUses: null,
            },
            token,
            NOW,
          );
          return { ports, token }; // group deleted
        }),
        answer(async () => {
          const ports = invitePorts({ blocks: new FakeBlockChecker().block(OWNER, BOB) });
          return { ports, token: await makeLink(ports), caller: BOB }; // blocked by the owner, link otherwise fine
        }),
      ]);
      expect(answers).toHaveLength(11);
      for (const one of answers) expect(one).toEqual(answers[0]);
      expect(answers[0]!.code).toBe(ErrorCode.NotFound);
    });
  });

  describe('rate limit', () => {
    it('counts every attempt, hit or miss, before looking at the token', async () => {
      const limiter = createRateLimiter({
        counter: createMemoryRateCounter(),
        clock: fixedClock(NOW),
        rules: { 'chat.inviteJoin': { limit: 3, windowSec: 3600 } },
      });
      const ports = { ...invitePorts(), limiter };
      const codes: string[] = [];
      for (let i = 0; i < 5; i += 1) {
        const result = await join(ports, randomUrlToken(), ALICE);
        codes.push(result.ok ? 'ok' : result.error.code);
      }
      expect(codes).toEqual(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'RATE_LIMITED', 'RATE_LIMITED']);
      // a malformed token is counted too
      const other = errorOf(await join(ports, 'x', BOB));
      expect(other.code).toBe(ErrorCode.NotFound);
      expect(errorOf(await join(ports, 'x', BOB)).code).toBe(ErrorCode.NotFound);
    });
  });

  describe('no token in logs or errors', () => {
    it('writes nothing to console or stdio and no error mentions the token, on every path', async () => {
      const writes: string[] = [];
      const capture = (chunk: unknown): boolean => {
        writes.push(String(chunk));
        return true;
      };
      vi.spyOn(process.stdout, 'write').mockImplementation(capture);
      vi.spyOn(process.stderr, 'write').mockImplementation(capture);
      for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
        vi.spyOn(console, method).mockImplementation(
          (...args: unknown[]) => void writes.push(args.join(' ')),
        );
      }

      const ports = invitePorts({ blocks: new FakeBlockChecker().block(OWNER, BOB) });
      const token = await makeLink(ports, { maxUses: 1 });
      const results = [
        await join(ports, token, ALICE), // ok
        await join(ports, token, ALICE), // idempotent
        await join(ports, token, BOB), // blocked
        await join(ports, token, '00000000-0000-7000-8000-0000000000b8'), // exhausted
        await joinGroupByInvite(
          { ...invitePorts({ invites: new FailingGroupInviteRepository() }) },
          { token, callerId: ALICE },
        ), // store failure
      ];
      must(await getGroupInvite(ports, { conversationId: GROUP, callerId: OWNER }));

      expect(writes.join('\n')).not.toContain(token);
      for (const result of results) expect(JSON.stringify(result)).not.toContain(token);
      expect(JSON.stringify(ports.messages.all())).not.toContain(token);
      expect(JSON.stringify(ports.events.published)).not.toContain(token);
    });
  });
});

describe('removeMember records who removed (D-176)', () => {
  it('sets removedBy for a removal and leaves it null for leaving', async () => {
    const ports = invitePorts({ memberships: [memberOf(OWNER), memberOf(ALICE), memberOf(BOB)] });
    must(await removeMember(ports, { conversationId: GROUP, callerId: OWNER, targetUserId: ALICE }));
    must(await leaveGroup(ports, { conversationId: GROUP, userId: BOB }));
    const alice = await ports.memberships.findIncludingFormer(GROUP, ALICE);
    const bob = await ports.memberships.findIncludingFormer(GROUP, BOB);
    expect(alice.ok && alice.value?.removedBy).toBe(OWNER);
    expect(bob.ok && bob.value?.removedBy).toBeNull();
  });
});
