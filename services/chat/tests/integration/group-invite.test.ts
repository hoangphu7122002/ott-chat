import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ErrorCode, randomUrlToken, systemClock, uuidv7 } from '@ott/kernel';
import { openDatabase } from '@ott/platform/postgres';
import { createGroupInviteRepository } from '@chat/adapters/outbound/store/group-invite-repository.js';
import { createMembershipRepository } from '@chat/adapters/outbound/store/membership-repository.js';
import { createTransactionRunner } from '@chat/adapters/outbound/store/transaction-runner.js';
import { addMember } from '@chat/application/add-member.js';
import { createGroupInvite, revokeGroupInvite } from '@chat/application/group-invite.js';
import { joinGroupByInvite } from '@chat/application/join-group-by-invite.js';
import { removeMember } from '@chat/application/remove-member.js';
import {
  addTestMember,
  chatDatabaseUrl,
  createTestGroupConversation,
  createTestMessage,
  db,
  sql,
  testUserId,
} from './support.js';

/**
 * F2, FR-2.12, D-176 against real Postgres: what the fakes cannot prove — the
 * stored hash, the one-live-link index, the conditional use count under real
 * concurrency, the row lock that serialises a join, and that a refused join
 * rolls back whole.
 *
 * A second pool with several connections: the shared `db` is the usual `max: 1`
 * pool, which would serialise "concurrent" calls and prove nothing about a race.
 */
const wide = openDatabase(chatDatabaseUrl, { max: 12 });
const invites = createGroupInviteRepository(wide.db);
const transaction = createTransactionRunner(wide.db);
const ports = { transaction, clock: systemClock };

const sha256 = (token: string): string => createHash('sha256').update(token).digest('hex');
const now = new Date();
const inDays = (days: number): Date => new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

const newGroup = async () => {
  const group = await createTestGroupConversation();
  await addTestMember(group.id, group.ownerId, { role: 'owner' });
  return group;
};

const issue = async (
  conversationId: string,
  ownerId: string,
  terms: { expiresAt?: Date | null; maxUses?: number | null } = {},
): Promise<string> => {
  const token = randomUrlToken();
  const stored = await invites.replaceActive(
    {
      id: uuidv7(),
      conversationId,
      createdBy: ownerId,
      createdAt: now,
      expiresAt: terms.expiresAt === undefined ? inDays(7) : terms.expiresAt,
      maxUses: terms.maxUses === undefined ? null : terms.maxUses,
    },
    token,
    now,
  );
  if (!stored.ok) throw new Error(stored.error.message);
  return token;
};

const rowsOf = (conversationId: string) =>
  sql<{ token_hash: string; revoked_at: Date | null; use_count: number }[]>`
    select token_hash, revoked_at, use_count from chat.group_invites
     where conversation_id = ${conversationId} order by created_at, id`;

describe('GroupInviteRepository', () => {
  it('stores only the SHA-256 of the token — the token appears in no column', async () => {
    const group = await newGroup();
    const token = await issue(group.id, group.ownerId);

    const rows = await sql`select * from chat.group_invites where conversation_id = ${group.id}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!['token_hash']).toBe(sha256(token));
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('regenerating retires the old row; exactly one is live; the old token locks to a revoked row', async () => {
    const group = await newGroup();
    const first = await issue(group.id, group.ownerId);
    const second = await issue(group.id, group.ownerId);

    const rows = await rowsOf(group.id);
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => r.revoked_at === null)).toHaveLength(1);

    const old = await transaction.run(async (stores) => stores.invites!.lockByToken(first));
    const current = await transaction.run(async (stores) => stores.invites!.lockByToken(second));
    expect(old.ok && old.value?.revokedAt).not.toBeNull();
    expect(current.ok && current.value?.revokedAt).toBeNull();
  });

  it('the partial unique index refuses a second live link for a group, even bypassing replaceActive', async () => {
    const group = await newGroup();
    await issue(group.id, group.ownerId);
    const insertSecond = sql`
      insert into chat.group_invites (id, conversation_id, token_hash, created_by)
      values (${uuidv7()}, ${group.id}, ${sha256(randomUrlToken())}, ${group.ownerId})`;
    await expect(insertSecond).rejects.toThrow();
  });

  it('two concurrent regenerations leave exactly one live link (the loser is a CONFLICT, never two)', async () => {
    const group = await newGroup();
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        invites.replaceActive(
          {
            id: uuidv7(),
            conversationId: group.id,
            createdBy: group.ownerId,
            createdAt: now,
            expiresAt: null,
            maxUses: null,
          },
          randomUrlToken(),
          now,
        ),
      ),
    );
    const live = (await rowsOf(group.id)).filter((r) => r.revoked_at === null);
    expect(live).toHaveLength(1);
    for (const result of results) {
      if (!result.ok) expect(result.error.code).toBe(ErrorCode.Conflict);
    }
    expect(results.some((r) => r.ok)).toBe(true);
  });

  it('a token already held by another invite is a CONFLICT whose text carries neither token nor hash', async () => {
    const a = await newGroup();
    const b = await newGroup();
    const shared = await issue(a.id, a.ownerId);
    const clash = await invites.replaceActive(
      {
        id: uuidv7(),
        conversationId: b.id,
        createdBy: b.ownerId,
        createdAt: now,
        expiresAt: null,
        maxUses: null,
      },
      shared,
      now,
    );
    expect(clash.ok).toBe(false);
    if (!clash.ok) {
      expect(clash.error.code).toBe(ErrorCode.Conflict);
      expect(JSON.stringify(clash.error)).not.toContain(shared);
      expect(JSON.stringify(clash.error)).not.toContain(sha256(shared));
    }
  });

  it('findLiveForGroup and revokeForGroup: revoke twice is not an error, a revoked link is not "live"', async () => {
    const group = await newGroup();
    await issue(group.id, group.ownerId);
    const live = await invites.findLiveForGroup(group.id);
    expect(live.ok && live.value).not.toBeNull();

    const first = await invites.revokeForGroup(group.id, now);
    const second = await invites.revokeForGroup(group.id, now);
    expect(first.ok && first.value).toBe(true);
    expect(second.ok && second.value).toBe(false);
    const after = await invites.findLiveForGroup(group.id);
    expect(after.ok && after.value).toBeNull();
  });

  it('an unknown token locks to nothing', async () => {
    const result = await transaction.run(async (stores) => stores.invites!.lockByToken(randomUrlToken()));
    expect(result.ok && result.value).toBeNull();
  });

  describe('consume — one conditional statement', () => {
    it('refuses a revoked invite, an expired one and a full one; changes nothing when it refuses', async () => {
      const group = await newGroup();
      const token = await issue(group.id, group.ownerId, { maxUses: 1 });
      const locked = await transaction.run(async (stores) => stores.invites!.lockByToken(token));
      const id = locked.ok && locked.value !== null ? locked.value.id : '';

      expect((await invites.consume(id, now)).ok).toBe(true);
      const full = await invites.consume(id, now);
      expect(full.ok && full.value).toBe(false); // used up
      expect((await rowsOf(group.id))[0]!.use_count).toBe(1);

      const gone = await newGroup();
      const expiring = await issue(gone.id, gone.ownerId, { expiresAt: inDays(1) });
      const lockedExpiring = await transaction.run(async (stores) => stores.invites!.lockByToken(expiring));
      const expiringId = lockedExpiring.ok && lockedExpiring.value !== null ? lockedExpiring.value.id : '';
      const afterExpiry = await invites.consume(expiringId, inDays(2));
      expect(afterExpiry.ok && afterExpiry.value).toBe(false);
      await invites.revokeForGroup(gone.id, now);
      const afterRevoke = await invites.consume(expiringId, now);
      expect(afterRevoke.ok && afterRevoke.value).toBe(false);
      expect((await rowsOf(gone.id))[0]!.use_count).toBe(0);
    });

    it('under 40 concurrent attempts on a max-of-3 invite exactly 3 succeed', async () => {
      const group = await newGroup();
      const token = await issue(group.id, group.ownerId, { maxUses: 3 });
      const locked = await transaction.run(async (stores) => stores.invites!.lockByToken(token));
      const id = locked.ok && locked.value !== null ? locked.value.id : '';

      const results = await Promise.all(Array.from({ length: 40 }, () => invites.consume(id, now)));

      expect(results.filter((r) => r.ok && r.value).length).toBe(3);
      expect((await rowsOf(group.id))[0]!.use_count).toBe(3);
    });
  });
});

describe('joinGroupByInvite on Postgres', () => {
  it('joins with joined_at_seq at the head and writes the system line above it', async () => {
    const group = await newGroup();
    const old = await createTestMessage(group.id, { senderId: group.ownerId });
    const token = await issue(group.id, group.ownerId);
    const alice = testUserId();

    const joined = await joinGroupByInvite(ports, { token, callerId: alice });

    expect(joined.ok && joined.value).toEqual({ conversationId: group.id, joined: true });
    const [member] = await sql<{ joined_at_seq: string }[]>`
      select joined_at_seq from chat.conversation_members
       where conversation_id = ${group.id} and user_id = ${alice} and deleted_at is null`;
    expect(Number(member?.joined_at_seq)).toBe(old.seq);
    const [line] = await sql<{ seq: string; system_event: { type: string; actorId: string } }[]>`
      select seq, system_event from chat.messages where conversation_id = ${group.id} and kind = 'system'`;
    expect(line?.system_event).toEqual({ type: 'member_joined', actorId: alice });
    expect(Number(line?.seq)).toBeGreaterThan(old.seq);
  });

  it('race: 10 different people on a max-of-1 link — exactly one joins, the rest get the 404', async () => {
    const group = await newGroup();
    const token = await issue(group.id, group.ownerId, { maxUses: 1 });
    const people = Array.from({ length: 10 }, () => testUserId());

    const results = await Promise.all(
      people.map((callerId) => joinGroupByInvite(ports, { token, callerId })),
    );

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    for (const r of results)
      if (!r.ok) expect(r.error).toEqual({ code: 'NOT_FOUND', message: 'invite not found' });
    expect((await rowsOf(group.id))[0]!.use_count).toBe(1);
    const members = await sql`
      select 1 from chat.conversation_members
       where conversation_id = ${group.id} and deleted_at is null and role = 'member'`;
    expect(members).toHaveLength(1);
    const lines =
      await sql`select 1 from chat.messages where conversation_id = ${group.id} and kind = 'system'`;
    expect(lines).toHaveLength(1);
  });

  it('race: one person tapping 8 times at once joins once, is counted once, and says so once', async () => {
    const group = await newGroup();
    const token = await issue(group.id, group.ownerId);
    const alice = testUserId();

    const results = await Promise.all(
      Array.from({ length: 8 }, () => joinGroupByInvite(ports, { token, callerId: alice })),
    );

    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.filter((r) => r.ok && r.value.joined)).toHaveLength(1);
    expect((await rowsOf(group.id))[0]!.use_count).toBe(1);
    const lines =
      await sql`select 1 from chat.messages where conversation_id = ${group.id} and kind = 'system'`;
    expect(lines).toHaveLength(1);
  });

  it('race: 25 people on an unlimited link are all counted', async () => {
    const group = await newGroup();
    const token = await issue(group.id, group.ownerId, { maxUses: null });
    const results = await Promise.all(
      Array.from({ length: 25 }, () => joinGroupByInvite(ports, { token, callerId: testUserId() })),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect((await rowsOf(group.id))[0]!.use_count).toBe(25);
  });

  it('a blocked joiner is refused and leaves no count, no member and no line', async () => {
    const group = await newGroup();
    const token = await issue(group.id, group.ownerId);
    const blocked = testUserId();
    await sql`insert into chat.blocks (blocker_id, blocked_id, source_at) values (${group.ownerId}, ${blocked}, now())`;

    const result = await joinGroupByInvite(ports, { token, callerId: blocked });

    expect(!result.ok && result.error.code).toBe(ErrorCode.NotFound);
    expect((await rowsOf(group.id))[0]!.use_count).toBe(0);
    const members =
      await sql`select 1 from chat.conversation_members where conversation_id = ${group.id} and user_id = ${blocked}`;
    expect(members).toHaveLength(0);
    const lines =
      await sql`select 1 from chat.messages where conversation_id = ${group.id} and kind = 'system'`;
    expect(lines).toHaveLength(0);
  });

  it('a removed member is refused by the link, and the owner adding them back clears removed_by', async () => {
    const group = await newGroup();
    const alice = testUserId();
    await addTestMember(group.id, alice);
    const removed = await removeMember(ports, {
      conversationId: group.id,
      callerId: group.ownerId,
      targetUserId: alice,
    });
    expect(removed.ok).toBe(true);
    const [row] = await sql<{ removed_by: string | null }[]>`
      select removed_by from chat.conversation_members where conversation_id = ${group.id} and user_id = ${alice}`;
    expect(row?.removed_by).toBe(group.ownerId);

    const token = await issue(group.id, group.ownerId);
    const refused = await joinGroupByInvite(ports, { token, callerId: alice });
    expect(!refused.ok && refused.error.code).toBe(ErrorCode.Forbidden);
    expect((await rowsOf(group.id))[0]!.use_count).toBe(0);

    const readded = await addMember(ports, {
      conversationId: group.id,
      callerId: group.ownerId,
      targetUserId: alice,
    });
    expect(readded.ok).toBe(true);
    const [after] = await sql<{ removed_by: string | null; deleted_at: Date | null }[]>`
      select removed_by, deleted_at from chat.conversation_members where conversation_id = ${group.id} and user_id = ${alice}`;
    expect(after?.removed_by).toBeNull();
    expect(after?.deleted_at).toBeNull();
  });

  it('someone who left on their own rejoins by the link with their original floor', async () => {
    const group = await newGroup();
    const alice = testUserId();
    await addTestMember(group.id, alice, { joinedAtSeq: 0 });
    await createTestMessage(group.id, { senderId: group.ownerId });
    const memberships = createMembershipRepository(wide.db);
    await memberships.remove(group.id, alice, now); // she left (no removedBy)
    const token = await issue(group.id, group.ownerId);

    const rejoined = await joinGroupByInvite(ports, { token, callerId: alice });

    expect(rejoined.ok && rejoined.value.joined).toBe(true);
    const [row] = await sql<{ deleted_at: Date | null; joined_at_seq: string }[]>`
      select deleted_at, joined_at_seq from chat.conversation_members where conversation_id = ${group.id} and user_id = ${alice}`;
    expect(row?.deleted_at).toBeNull();
    expect(Number(row?.joined_at_seq)).toBe(0);
  });

  it('revoking does not remove anyone, and the old link stops at once', async () => {
    const group = await newGroup();
    const token = await issue(group.id, group.ownerId);
    const alice = testUserId();
    await joinGroupByInvite(ports, { token, callerId: alice });

    const revoked = await revokeGroupInvite(ports, { conversationId: group.id, callerId: group.ownerId });
    expect(revoked.ok).toBe(true);

    const late = await joinGroupByInvite(ports, { token, callerId: testUserId() });
    expect(!late.ok && late.error.code).toBe(ErrorCode.NotFound);
    const stillIn = await sql`
      select 1 from chat.conversation_members where conversation_id = ${group.id} and user_id = ${alice} and deleted_at is null`;
    expect(stillIn).toHaveLength(1);
  });

  it('expiry is enforced by the clock the use case is given', async () => {
    const group = await newGroup();
    const token = await issue(group.id, group.ownerId, { expiresAt: inDays(1) });
    const later = { transaction, clock: { now: () => inDays(2) } };
    const refused = await joinGroupByInvite(later, { token, callerId: testUserId() });
    expect(!refused.ok && refused.error.code).toBe(ErrorCode.NotFound);
    const stillFine = await joinGroupByInvite(ports, { token, callerId: testUserId() });
    expect(stillFine.ok).toBe(true);
  });

  it('createGroupInvite end to end: owner only, token returned once, only a hash stored', async () => {
    const group = await newGroup();
    const stranger = testUserId();
    const refused = await createGroupInvite(ports, { conversationId: group.id, callerId: stranger });
    expect(!refused.ok && refused.error.code).toBe(ErrorCode.NotFound);

    const created = await createGroupInvite(ports, { conversationId: group.id, callerId: group.ownerId });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const rows = await sql`select * from chat.group_invites where conversation_id = ${group.id}`;
    expect(JSON.stringify(rows)).not.toContain(created.value.token);
    expect(rows[0]!['token_hash']).toBe(sha256(created.value.token));
  });
});

// Keep the shared single-connection pool referenced: `support.ts` opens it for every other test file.
void db;
