import { uuidv7 } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { createAccountDeletionRepository } from '@identity/adapters/outbound/store/account-deletion-repository.js';
import { createAdminAccountRepository } from '@identity/adapters/outbound/store/admin-account-repository.js';
import { DELETION_STEPS, type AccountDeletion } from '@identity/domain/account-deletion.js';
import { createTestProfile, db, sql } from './support.js';

const deletions = createAccountDeletionRepository(db);
const adminAccounts = createAdminAccountRepository(db);

const must = <T>(result: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

const NOW = new Date('2026-11-18T10:00:00.000Z');

const request = (targetId: string, by: { requestedBy?: string; admin?: string; redrive?: boolean } = {}) =>
  deletions.request({
    targetId,
    requestedBy: by.requestedBy ?? by.admin ?? targetId,
    reason: 'because',
    auditedActorId: by.admin ?? null,
    redrive: by.redrive ?? by.admin !== undefined,
    now: NOW,
  });

const outboxOf = (userId: string, type: string) =>
  sql<{ payload: Record<string, unknown> }[]>`
    select payload from identity.outbox where type = ${type} and payload ->> 'userId' = ${userId}`;

/** A person with one of everything identity holds about them, and someone on the other side of each. */
const populated = async () => {
  const subject = await createTestProfile({ displayName: 'Subject' });
  const friend = await createTestProfile();
  const stranger = await createTestProfile();
  await sql`insert into identity.contacts (owner_id, contact_id) values (${subject.id}, ${friend.id}), (${friend.id}, ${subject.id})`;
  await sql`insert into identity.friend_requests (id, from_user_id, to_user_id, status)
            values (${uuidv7()}, ${subject.id}, ${friend.id}, 'accepted'),
                   (${uuidv7()}, ${stranger.id}, ${subject.id}, 'pending')`;
  await sql`insert into identity.blocks (blocker_id, blocked_id) values (${subject.id}, ${stranger.id}), (${stranger.id}, ${subject.id})`;
  await sql`insert into identity.friend_qr_tokens (user_id, token) values (${subject.id}, ${`qr-${subject.id}`})`;
  await sql`update identity.profiles
               set avatar_url = 'https://cdn.test/a.png', cover_url = 'https://cdn.test/c.webp'
             where id = ${subject.id}`;
  return { subject, friend, stranger };
};

describe('AccountDeletionRepository.request (FR-1.10, FR-1.11, D-147)', () => {
  it('soft-deletes and anonymises the profile, and ends every contact, friend request and block both ways', async () => {
    const { subject, friend, stranger } = await populated();

    const saga = must(await request(subject.id));

    expect(saga).toMatchObject({ userId: subject.id, status: 'pending', stepsDone: [], reason: 'because' });
    const [profile] = await sql<
      {
        display_name: string;
        email: string;
        avatar_url: string | null;
        cover_url: string | null;
        deleted_at: Date | null;
      }[]
    >`select display_name, email, avatar_url, cover_url, deleted_at from identity.profiles where id = ${subject.id}`;
    expect(profile?.display_name).toBe('Deleted user');
    expect(profile?.email).toBe(`deleted-${subject.id}@deleted.invalid`);
    expect(profile?.avatar_url).toBeNull();
    expect(profile?.cover_url).toBeNull(); // D-167: the cover goes with the avatar
    expect(profile?.deleted_at).not.toBeNull();
    // D-175: the friend QR dies with the account.
    const qr =
      await sql`select 1 from identity.friend_qr_tokens where user_id = ${subject.id} and deleted_at is null`;
    expect(qr).toHaveLength(0);

    const live = async (query: Promise<{ n: string }[]>) => Number((await query)[0]?.n);
    expect(
      await live(sql`select count(*)::text n from identity.contacts
                      where (owner_id = ${subject.id} or contact_id = ${subject.id}) and deleted_at is null`),
    ).toBe(0);
    expect(
      await live(sql`select count(*)::text n from identity.friend_requests
                      where (from_user_id = ${subject.id} or to_user_id = ${subject.id}) and deleted_at is null`),
    ).toBe(0);
    expect(
      await live(sql`select count(*)::text n from identity.blocks
                      where (blocker_id = ${subject.id} or blocked_id = ${subject.id}) and deleted_at is null`),
    ).toBe(0);

    // The other side's own rows are untouched: nobody else's profile changed.
    const [other] = await sql<{ display_name: string; deleted_at: Date | null }[]>`
      select display_name, deleted_at from identity.profiles where id in (${friend.id}, ${stranger.id}) limit 1`;
    expect(other?.deleted_at).toBeNull();
  });

  it('stops sign-in: the auth user is banned for a very long time, and still exists until the last step', async () => {
    const { subject } = await populated();

    must(await request(subject.id));

    const [auth] = await sql<{ banned_until: Date | null }[]>`
      select banned_until from auth.users where id = ${subject.id}`;
    expect(auth?.banned_until).not.toBeNull();
    expect(new Date(auth?.banned_until as unknown as string).getTime()).toBeGreaterThan(
      Date.now() + 50 * 365 * 24 * 3600 * 1000,
    );
  });

  it('writes AccountDeleted to the outbox in the same transaction, and the profile snapshot says "Deleted user"', async () => {
    const { subject } = await populated();

    must(await request(subject.id));

    const events = await outboxOf(subject.id, 'AccountDeleted');
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({ type: 'AccountDeleted', userId: subject.id });
    expect(typeof events[0]?.payload['eventId']).toBe('string');

    const profiles = await sql<{ payload: Record<string, unknown> }[]>`
      select payload from identity.outbox
       where type = 'ProfileChanged' and payload ->> 'userId' = ${subject.id}
       order by occurred_at desc limit 1`;
    expect(profiles[0]?.payload).toMatchObject({ displayName: 'Deleted user', avatarUrl: null });
    expect(profiles[0]?.payload['deletedAt']).not.toBeNull();
  });

  it('audits an admin request, and not a user’s own', async () => {
    const admin = await createTestProfile();
    const target = await createTestProfile();
    const self = await createTestProfile();

    must(await request(target.id, { admin: admin.id }));
    must(await request(self.id));

    const audits = await sql<
      { actor_id: string; action: string; target_id: string; reason: string | null }[]
    >`
      select actor_id, action, target_id, reason from identity.admin_audit
       where target_id in (${target.id}, ${self.id})`;
    expect(audits).toEqual([
      { actor_id: admin.id, action: 'delete', target_id: target.id, reason: 'because' },
    ]);
    expect(must(await request(target.id, { admin: admin.id, redrive: false })).requestedBy).toBe(admin.id);
  });

  it('is idempotent: asking again returns the same saga and writes no second event', async () => {
    const { subject } = await populated();

    const first = must(await request(subject.id));
    const again = must(await request(subject.id));

    expect(again).toEqual(first);
    expect(await outboxOf(subject.id, 'AccountDeleted')).toHaveLength(1);
  });

  it('an admin sending it again re-drives a blocked saga: failures forgotten, the event sent again', async () => {
    const admin = await createTestProfile();
    const { subject } = await populated();
    must(await request(subject.id, { admin: admin.id }));
    must(await deletions.recordStep(subject.id, 'chat', 'done', null));
    must(await deletions.recordStep(subject.id, 'media', 'failed', 'S3 said no'));

    const blocked = must(await deletions.find(subject.id));
    expect(blocked?.status).toBe('blocked');

    const driven = must(await request(subject.id, { admin: admin.id }));

    expect(driven.status).toBe('in_progress');
    expect(driven.stepsDone).toEqual(['chat']);
    expect(driven.stepsFailed).toEqual({});
    expect(await outboxOf(subject.id, 'AccountDeleted')).toHaveLength(2);
  });

  it('an unknown account is NOT_FOUND and nothing is written', async () => {
    const ghost = uuidv7();

    const result = await request(ghost);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('NOT_FOUND');
    expect(await outboxOf(ghost, 'AccountDeleted')).toHaveLength(0);
  });
});

describe('AccountDeletionRepository.recordStep and complete (FR-1.12, D-147)', () => {
  const started = async (): Promise<string> => {
    const { subject } = await populated();
    must(await request(subject.id));
    return subject.id;
  };

  it('records steps once each, in any order, and reports the saga as it stands', async () => {
    const id = await started();

    const a = must(await deletions.recordStep(id, 'media', 'done', null)) as AccountDeletion;
    const b = must(await deletions.recordStep(id, 'media', 'done', null)) as AccountDeletion;
    const c = must(await deletions.recordStep(id, 'chat', 'done', null)) as AccountDeletion;

    expect(a.stepsDone).toEqual(['media']);
    expect(b.stepsDone).toEqual(['media']);
    expect([...c.stepsDone].sort()).toEqual(['chat', 'media']);
    expect(c.status).toBe('in_progress');
  });

  it('four reports at the same instant all land — the row lock serialises them, none is lost', async () => {
    const id = await started();

    await Promise.all(DELETION_STEPS.map((step) => deletions.recordStep(id, step, 'done', null)));

    const saga = must(await deletions.find(id)) as AccountDeletion;
    expect([...saga.stepsDone].sort()).toEqual([...DELETION_STEPS].sort());
  });

  it('a failed step is stored with its reason and blocks the saga; a later done clears it', async () => {
    const id = await started();

    const failed = must(await deletions.recordStep(id, 'analytics', 'failed', 'db down')) as AccountDeletion;
    expect(failed.status).toBe('blocked');
    expect(failed.stepsFailed).toEqual({ analytics: 'db down' });

    const retried = must(await deletions.recordStep(id, 'analytics', 'done', null)) as AccountDeletion;
    expect(retried.stepsFailed).toEqual({});
    expect(retried.status).toBe('in_progress');
  });

  it('a report for an account with no saga is null — the caller acknowledges and drops it', async () => {
    expect(must(await deletions.recordStep(uuidv7(), 'chat', 'done', null))).toBeNull();
  });

  it('complete removes the sign-in last and marks the saga completed; the account stays listed, with its saga', async () => {
    const id = await started();
    for (const step of DELETION_STEPS) must(await deletions.recordStep(id, step, 'done', null));

    const done = must(await deletions.complete(id, NOW)) as AccountDeletion;

    expect(done.status).toBe('completed');
    expect(done.completedAt).toEqual(NOW);
    const auth = await sql`select 1 from auth.users where id = ${id}`;
    expect(auth).toHaveLength(0);
    const profile = await sql`select 1 from identity.profiles where id = ${id}`;
    expect(profile).toHaveLength(1); // soft-deleted, never removed (NFR-10)

    const listed = must(await adminAccounts.find(id));
    expect(listed).toMatchObject({ userId: id, deleted: true, lockedUntil: null });
    expect(listed?.deletion?.status).toBe('completed');
  });

  it('complete twice, and a report after completion, change nothing', async () => {
    const id = await started();
    for (const step of DELETION_STEPS) must(await deletions.recordStep(id, step, 'done', null));
    const first = must(await deletions.complete(id, NOW)) as AccountDeletion;

    const second = must(
      await deletions.complete(id, new Date('2027-01-01T00:00:00.000Z')),
    ) as AccountDeletion;
    const late = must(await deletions.recordStep(id, 'chat', 'failed', 'stale')) as AccountDeletion;

    expect(second.completedAt).toEqual(first.completedAt);
    expect(late.status).toBe('completed');
    expect(late.stepsFailed).toEqual({});
  });

  it('complete for an account with no saga is null and removes nothing', async () => {
    const other = await createTestProfile();

    expect(must(await deletions.complete(other.id, NOW))).toBeNull();
    expect(await sql`select 1 from auth.users where id = ${other.id}`).toHaveLength(1);
  });
});

describe('the admin accounts list, with a saga (D-147)', () => {
  it('shows the saga on the account, step by step, while it runs', async () => {
    const id = (await populated()).subject.id;
    must(await request(id));
    must(await deletions.recordStep(id, 'chat', 'done', null));

    const account = must(await adminAccounts.find(id));

    expect(account?.deleted).toBe(true);
    expect(account?.deletion).toMatchObject({ status: 'in_progress', stepsDone: ['chat'], userId: id });
  });

  it('an account that never asked has no saga', async () => {
    const plain = await createTestProfile();

    expect(must(await adminAccounts.find(plain.id))?.deletion).toBeNull();
  });
});
