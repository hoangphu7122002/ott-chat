import { systemClock, uuidv7 } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { createAccountErasureStore } from '@chat/adapters/outbound/store/account-erasure-store.js';
import { createTransactionRunner } from '@chat/adapters/outbound/store/transaction-runner.js';
import { eraseAccount } from '@chat/application/erase-account.js';
import { FakeConnectionRepository } from '@chat/tests/unit/fakes.js';
import { db, sql, testUserId } from './support.js';

const erasure = createAccountErasureStore(db);
const ports = () => ({
  transaction: createTransactionRunner(db),
  erasure,
  connections: new FakeConnectionRepository(),
  clock: systemClock,
});

const must = <T>(result: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

const group = async (ownerId: string, name = 'g'): Promise<string> => {
  const id = uuidv7();
  await sql`insert into chat.conversations (id, kind, name, owner_id) values (${id}, 'group', ${name}, ${ownerId})`;
  return id;
};

const direct = async (): Promise<string> => {
  const id = uuidv7();
  await sql`insert into chat.conversations (id, kind, direct_key) values (${id}, 'direct', ${id})`;
  return id;
};

const join = async (conversationId: string, userId: string, role: 'owner' | 'member', joinedAt: string) => {
  await sql`insert into chat.conversation_members (conversation_id, user_id, role, joined_at)
            values (${conversationId}, ${userId}, ${role}, ${joinedAt}::timestamptz)`;
};

const say = async (
  conversationId: string,
  senderId: string,
  body: string,
  mediaKey: string | null = null,
) => {
  const id = uuidv7();
  await sql`insert into chat.messages (id, conversation_id, sender_id, kind, body, media_key, client_msg_id)
            values (${id}, ${conversationId}, ${senderId}, ${mediaKey === null ? 'text' : 'image'},
                    ${mediaKey === null ? body : null}, ${mediaKey}, ${uuidv7()})`;
  return id;
};

const liveMember = async (conversationId: string, userId: string): Promise<boolean> =>
  (
    await sql`select 1 from chat.conversation_members
               where conversation_id = ${conversationId} and user_id = ${userId} and deleted_at is null`
  ).length > 0;

/**
 * `gone` owns `shared` (with `old`, joined first, and `new`) and `solo` (alone);
 * is a member of `theirs` (owned by `old`) and of a direct conversation with `old`;
 * has sent text and a picture, reacted, and blocked someone.
 */
const world = async () => {
  const gone = testUserId();
  const old = testUserId();
  const fresh = testUserId();
  const stranger = testUserId();

  const shared = await group(gone, 'shared');
  await join(shared, gone, 'owner', '2026-01-01T00:00:00Z');
  await join(shared, fresh, 'member', '2026-03-01T00:00:00Z');
  await join(shared, old, 'member', '2026-02-01T00:00:00Z');

  const solo = await group(gone, 'solo');
  await join(solo, gone, 'owner', '2026-01-01T00:00:00Z');

  const theirs = await group(old, 'theirs');
  await join(theirs, old, 'owner', '2026-01-01T00:00:00Z');
  await join(theirs, gone, 'member', '2026-01-02T00:00:00Z');

  const dm = await direct();
  await join(dm, gone, 'member', '2026-01-01T00:00:00Z');
  await join(dm, old, 'member', '2026-01-01T00:00:00Z');

  const text = await say(theirs, gone, 'hello there');
  const picture = await say(theirs, gone, '', `uploads/${gone}/pic`);
  const theirText = await say(theirs, old, 'hi');
  await sql`insert into chat.reactions (message_id, user_id, reaction) values (${theirText}, ${gone}, 'heart'), (${text}, ${old}, 'heart')`;
  await sql`insert into chat.users (id, display_name, avatar_url, profile_at) values (${gone}, 'Gone Person', 'https://cdn.test/x.png', now())`;
  await sql`insert into chat.blocks (blocker_id, blocked_id, source_at) values (${gone}, ${stranger}, now()), (${stranger}, ${gone}, now())`;
  return { gone, old, fresh, stranger, shared, solo, theirs, dm, text, picture, theirText };
};

describe('eraseAccount against chat’s database (FR-1.12, FR-2.5, D-147)', () => {
  it('hands a group to the longest-standing member, closes one with nobody else, and leaves the rest', async () => {
    const w = await world();

    must(await eraseAccount(ports(), { userId: w.gone }));

    const [shared] = await sql<{ owner_id: string; deleted_at: Date | null }[]>`
      select owner_id, deleted_at from chat.conversations where id = ${w.shared}`;
    expect(shared).toMatchObject({ owner_id: w.old, deleted_at: null });
    const roles = await sql<{ user_id: string; role: string }[]>`
      select user_id, role from chat.conversation_members
       where conversation_id = ${w.shared} and deleted_at is null order by user_id`;
    expect(roles.find((r) => r.user_id === w.old)?.role).toBe('owner');
    expect(roles.find((r) => r.user_id === w.fresh)?.role).toBe('member');

    const [solo] = await sql<{ deleted_at: Date | null }[]>`
      select deleted_at from chat.conversations where id = ${w.solo}`;
    expect(solo?.deleted_at).not.toBeNull();

    for (const id of [w.shared, w.solo, w.theirs, w.dm]) expect(await liveMember(id, w.gone)).toBe(false);
    expect(await liveMember(w.dm, w.old)).toBe(true);
    expect(await liveMember(w.shared, w.old)).toBe(true);
  });

  it('writes the owner-transferred and left lines for the people still there', async () => {
    const w = await world();

    must(await eraseAccount(ports(), { userId: w.gone }));

    const lines = await sql<{ system_event: { type: string; actorId: string; userId?: string } }[]>`
      select system_event from chat.messages
       where conversation_id = ${w.shared} and kind = 'system' order by seq`;
    expect(lines.map((l) => l.system_event.type)).toEqual(['owner_transferred', 'member_left']);
    expect(lines[0]?.system_event).toMatchObject({ actorId: w.gone, userId: w.old });
  });

  it('keeps what they wrote, retracts what carries a file, removes their reactions, and scrubs their name', async () => {
    const w = await world();

    must(await eraseAccount(ports(), { userId: w.gone }));

    const [text] = await sql<{ body: string; retracted_at: Date | null }[]>`
      select body, retracted_at from chat.messages where id = ${w.text}`;
    expect(text).toMatchObject({ body: 'hello there', retracted_at: null });

    const [picture] = await sql<
      { retracted_at: Date | null; retracted_by: string; retracted_reason: string }[]
    >`
      select retracted_at, retracted_by, retracted_reason from chat.messages where id = ${w.picture}`;
    expect(picture?.retracted_at).not.toBeNull();
    expect(picture).toMatchObject({ retracted_by: w.gone, retracted_reason: 'account_deleted' });

    expect(await sql`select 1 from chat.reactions where user_id = ${w.gone}`).toHaveLength(0);
    expect(await sql`select 1 from chat.reactions where user_id = ${w.old}`).toHaveLength(1); // others' stay

    const [user] = await sql<{ display_name: string; avatar_url: string | null }[]>`
      select display_name, avatar_url from chat.users where id = ${w.gone}`;
    expect(user).toEqual({ display_name: 'Deleted user', avatar_url: null });
  });

  it('ends blocks in both directions, and leaves other people’s messages alone', async () => {
    const w = await world();

    must(await eraseAccount(ports(), { userId: w.gone }));

    expect(
      await sql`select 1 from chat.blocks where (blocker_id = ${w.gone} or blocked_id = ${w.gone}) and deleted_at is null`,
    ).toHaveLength(0);
    const [theirs] = await sql<{ retracted_at: Date | null }[]>`
      select retracted_at from chat.messages where id = ${w.theirText}`;
    expect(theirs?.retracted_at).toBeNull();
  });

  it('is idempotent: a second run succeeds and changes nothing — no second transfer, no second line', async () => {
    const w = await world();
    must(await eraseAccount(ports(), { userId: w.gone }));
    const before =
      await sql`select id from chat.messages where kind = 'system' and conversation_id = ${w.shared}`;

    must(await eraseAccount(ports(), { userId: w.gone }));

    const after =
      await sql`select id from chat.messages where kind = 'system' and conversation_id = ${w.shared}`;
    expect(after).toHaveLength(before.length);
    const [shared] = await sql<
      { owner_id: string }[]
    >`select owner_id from chat.conversations where id = ${w.shared}`;
    expect(shared?.owner_id).toBe(w.old);
  });

  it('resumes after a crash between the hand-over and the leave', async () => {
    const w = await world();
    // The half that happened before the crash: ownership moved, the leave did not.
    await sql`update chat.conversations set owner_id = ${w.old} where id = ${w.shared}`;
    await sql`update chat.conversation_members set role = 'owner' where conversation_id = ${w.shared} and user_id = ${w.old}`;
    await sql`update chat.conversation_members set role = 'member' where conversation_id = ${w.shared} and user_id = ${w.gone}`;

    must(await eraseAccount(ports(), { userId: w.gone }));

    expect(await liveMember(w.shared, w.gone)).toBe(false);
    const lines = await sql<{ system_event: { type: string } }[]>`
      select system_event from chat.messages where conversation_id = ${w.shared} and kind = 'system'`;
    expect(lines.map((l) => l.system_event.type)).toEqual(['member_left']);
  });

  it('touches nobody else: an unrelated user’s groups, messages and name are as they were', async () => {
    const w = await world();
    const bystander = testUserId();
    const mine = await group(bystander, 'mine');
    await join(mine, bystander, 'owner', '2026-01-01T00:00:00Z');
    const saying = await say(mine, bystander, 'untouched');
    await sql`insert into chat.users (id, display_name, profile_at) values (${bystander}, 'Bystander', now())`;

    must(await eraseAccount(ports(), { userId: w.gone }));

    expect(await liveMember(mine, bystander)).toBe(true);
    const [message] = await sql<
      { retracted_at: Date | null }[]
    >`select retracted_at from chat.messages where id = ${saying}`;
    expect(message?.retracted_at).toBeNull();
    const [name] = await sql<
      { display_name: string }[]
    >`select display_name from chat.users where id = ${bystander}`;
    expect(name?.display_name).toBe('Bystander');
  });

  it('an account chat has never heard of is erased as a no-op, and still gets the "Deleted user" row', async () => {
    const ghost = testUserId();

    must(await eraseAccount(ports(), { userId: ghost }));

    const [user] = await sql<
      { display_name: string }[]
    >`select display_name from chat.users where id = ${ghost}`;
    expect(user?.display_name).toBe('Deleted user');
  });
});

describe('AccountErasureStore, method by method (the contract each docstring claims)', () => {
  it('ownedGroups lists only live groups they own and are still in', async () => {
    const w = await world();

    expect([...must(await erasure.ownedGroups(w.gone))].sort()).toEqual([w.shared, w.solo].sort());
    expect(must(await erasure.ownedGroups(w.stranger))).toEqual([]);
  });

  it('membersSince leaves out the leaver and carries when each member joined', async () => {
    const w = await world();

    const members = must(await erasure.membersSince(w.shared, w.gone));

    expect(members.map((m) => m.userId).sort()).toEqual([w.fresh, w.old].sort());
    expect(members.find((m) => m.userId === w.old)?.joinedAt).toEqual(new Date('2026-02-01T00:00:00Z'));
  });

  it('removeMemberships counts only what it removed, so a second call is 0', async () => {
    const w = await world();

    expect(must(await erasure.removeMemberships(w.gone, new Date()))).toBe(4);
    expect(must(await erasure.removeMemberships(w.gone, new Date()))).toBe(0);
  });

  it('retractAttachments never touches a message that was already retracted', async () => {
    const w = await world();
    await sql`update chat.messages set retracted_at = now(), retracted_by = null, retracted_reason = 'moderation'
               where id = ${w.picture}`;

    expect(must(await erasure.retractAttachments(w.gone, new Date()))).toBe(0);
    const [row] = await sql<
      { retracted_reason: string }[]
    >`select retracted_reason from chat.messages where id = ${w.picture}`;
    expect(row?.retracted_reason).toBe('moderation');
  });
});
