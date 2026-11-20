import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createDirectoryWriter } from '@chat/adapters/outbound/store/directory-writer.js';
import type { DirectoryEvent } from '@chat/application/ports.js';
import { db, sql } from './support.js';

const writer = createDirectoryWriter(db);

const at = (seconds: number): string => new Date(Date.UTC(2026, 9, 1, 0, 0, seconds)).toISOString();

const profile = (userId: string, seconds: number, displayName: string, avatarUrl: string | null = null) =>
  ({
    type: 'ProfileChanged',
    eventId: uuidv7(),
    occurredAt: at(seconds),
    userId,
    email: `${userId}@example.test`,
    displayName,
    avatarUrl,
    createdAt: at(0),
    deletedAt: null,
  }) satisfies DirectoryEvent;

const admin = (userId: string, seconds: number, isAdmin: boolean) =>
  ({
    type: 'AdminChanged',
    eventId: uuidv7(),
    occurredAt: at(seconds),
    userId,
    email: `${userId}@example.test`,
    isAdmin,
  }) satisfies DirectoryEvent;

const block = (blockerId: string, blockedId: string, seconds: number, lifted: boolean) =>
  ({
    type: 'BlockChanged',
    eventId: uuidv7(),
    occurredAt: at(seconds),
    blockerId,
    blockedId,
    deletedAt: lifted ? at(seconds) : null,
  }) satisfies DirectoryEvent;

const friendship = (
  requestId: string,
  fromUserId: string,
  toUserId: string,
  seconds: number,
  status: string,
  ended = false,
) =>
  ({
    type: 'FriendshipChanged',
    eventId: uuidv7(),
    occurredAt: at(seconds),
    requestId,
    fromUserId,
    toUserId,
    status,
    deletedAt: ended ? at(seconds) : null,
  }) satisfies DirectoryEvent;

const outcome = async (event: DirectoryEvent): Promise<string | undefined> => {
  const result = await writer.apply(event);
  return result.ok ? result.value : undefined;
};

const userRow = async (id: string) => {
  const rows = await sql<
    {
      display_name: string | null;
      avatar_url: string | null;
      is_admin: boolean;
      profile_at: Date | null;
      admin_at: Date | null;
      show_read_receipts: boolean;
      show_last_seen: boolean;
    }[]
  >`select display_name, avatar_url, is_admin, profile_at, admin_at, show_read_receipts, show_last_seen from chat.users where id = ${id}`;
  return rows[0];
};

const blockRow = async (blockerId: string, blockedId: string) => {
  const rows = await sql<{ deleted_at: Date | null }[]>`
    select deleted_at from chat.blocks where blocker_id = ${blockerId} and blocked_id = ${blockedId}`;
  return rows[0];
};

describe('directory writer: ProfileChanged', () => {
  it('inserts a user, then a newer snapshot replaces it', async () => {
    const id = uuidv7();
    expect(await outcome(profile(id, 10, 'An', null))).toBe('applied');
    expect(await outcome(profile(id, 20, 'An Nguyen', 'https://cdn.test/a.webp'))).toBe('applied');

    const row = await userRow(id);
    expect(row?.display_name).toBe('An Nguyen');
    expect(row?.avatar_url).toBe('https://cdn.test/a.webp');
  });

  it('an older snapshot arriving late is stale and changes nothing', async () => {
    const id = uuidv7();
    await writer.apply(profile(id, 20, 'Newer'));

    expect(await outcome(profile(id, 10, 'Older'))).toBe('stale');
    expect((await userRow(id))?.display_name).toBe('Newer');
  });

  it('the same snapshot twice is stale the second time', async () => {
    const id = uuidv7();
    const event = profile(id, 10, 'Once');
    expect(await outcome(event)).toBe('applied');
    expect(await outcome(event)).toBe('stale');
  });
});

describe('directory writer: privacy flags (D-173)', () => {
  it('a snapshot without the flags (from before the toggles) reads as shared', async () => {
    const id = uuidv7();
    await outcome(profile(id, 10, 'An'));
    const row = await userRow(id);
    expect(row?.show_read_receipts).toBe(true);
    expect(row?.show_last_seen).toBe(true);
  });

  it('copies the flags from a newer snapshot and turns them back on', async () => {
    const id = uuidv7();
    await outcome(profile(id, 10, 'An'));
    expect(await outcome({ ...profile(id, 20, 'An'), showReadReceipts: false, showLastSeen: false })).toBe(
      'applied',
    );
    expect(await userRow(id)).toMatchObject({ show_read_receipts: false, show_last_seen: false });

    await outcome({ ...profile(id, 30, 'An'), showReadReceipts: true, showLastSeen: false });
    expect(await userRow(id)).toMatchObject({ show_read_receipts: true, show_last_seen: false });
  });

  it('an older snapshot does not undo a newer privacy choice', async () => {
    const id = uuidv7();
    await outcome({ ...profile(id, 20, 'An'), showReadReceipts: false });
    expect(await outcome({ ...profile(id, 10, 'An'), showReadReceipts: true })).toBe('stale');
    expect((await userRow(id))?.show_read_receipts).toBe(false);
  });
});

describe('directory writer: AdminChanged and the two clocks', () => {
  it('grants then revokes, newest wins', async () => {
    const id = uuidv7();
    expect(await outcome(admin(id, 10, true))).toBe('applied');
    expect((await userRow(id))?.is_admin).toBe(true);

    expect(await outcome(admin(id, 5, false))).toBe('stale');
    expect((await userRow(id))?.is_admin).toBe(true);

    expect(await outcome(admin(id, 20, false))).toBe('applied');
    expect((await userRow(id))?.is_admin).toBe(false);
  });

  it('AdminChanged before ProfileChanged creates a nameless admin the profile then fills in', async () => {
    const id = uuidv7();
    expect(await outcome(admin(id, 50, true))).toBe('applied');
    const before = await userRow(id);
    expect(before?.display_name).toBeNull();
    expect(before?.is_admin).toBe(true);

    // A profile snapshot *older* than the admin one is still newer than the
    // profile clock, which is null: the clocks are independent.
    expect(await outcome(profile(id, 10, 'Late Name'))).toBe('applied');
    const after = await userRow(id);
    expect(after?.display_name).toBe('Late Name');
    expect(after?.is_admin).toBe(true);
  });

  it('a profile change does not move the admin clock, nor the reverse', async () => {
    const id = uuidv7();
    await writer.apply(profile(id, 30, 'Name'));
    // Older than the profile snapshot, but the admin clock is still null.
    expect(await outcome(admin(id, 10, true))).toBe('applied');
    expect(await outcome(profile(id, 20, 'Stale Name'))).toBe('stale');

    const row = await userRow(id);
    expect(row?.display_name).toBe('Name');
    expect(row?.is_admin).toBe(true);
    expect(
      row?.profile_at === null || row === undefined ? null : new Date(row.profile_at).toISOString(),
    ).toBe(at(30));
    expect(row?.admin_at === null || row === undefined ? null : new Date(row.admin_at).toISOString()).toBe(
      at(10),
    );
  });
});

describe('directory writer: BlockChanged', () => {
  it('inserts a block, lifts it with a newer snapshot, and re-blocks', async () => {
    const [a, b] = [uuidv7(), uuidv7()];
    expect(await outcome(block(a, b, 10, false))).toBe('applied');
    expect((await blockRow(a, b))?.deleted_at).toBeNull();

    expect(await outcome(block(a, b, 20, true))).toBe('applied');
    expect((await blockRow(a, b))?.deleted_at).not.toBeNull();

    expect(await outcome(block(a, b, 30, false))).toBe('applied');
    expect((await blockRow(a, b))?.deleted_at).toBeNull();
  });

  it('a stale lift does not undo a newer block', async () => {
    const [a, b] = [uuidv7(), uuidv7()];
    await writer.apply(block(a, b, 30, false));

    expect(await outcome(block(a, b, 20, true))).toBe('stale');
    expect((await blockRow(a, b))?.deleted_at).toBeNull();
  });

  it('the same block snapshot twice is stale the second time', async () => {
    const [a, b] = [uuidv7(), uuidv7()];
    const event = block(a, b, 10, false);
    expect(await outcome(event)).toBe('applied');
    expect(await outcome(event)).toBe('stale');
  });

  it('direction matters: a→b does not write b→a', async () => {
    const [a, b] = [uuidv7(), uuidv7()];
    await writer.apply(block(a, b, 10, false));
    expect(await blockRow(b, a)).toBeUndefined();
  });
});

describe('directory writer: FriendshipChanged (D-159)', () => {
  const friendshipRow = async (requestId: string) => {
    const rows = await sql<{ status: string; deleted_at: Date | null }[]>`
      select status, deleted_at from chat.friendships where request_id = ${requestId}`;
    return rows[0];
  };

  it('inserts a pending request, accepts it with a newer snapshot, and ends it', async () => {
    const [request, a, b] = [uuidv7(), uuidv7(), uuidv7()];
    expect(await outcome(friendship(request, a, b, 10, 'pending'))).toBe('applied');
    expect((await friendshipRow(request))?.status).toBe('pending');

    expect(await outcome(friendship(request, a, b, 20, 'accepted'))).toBe('applied');
    expect((await friendshipRow(request))?.status).toBe('accepted');

    expect(await outcome(friendship(request, a, b, 30, 'accepted', true))).toBe('applied');
    expect((await friendshipRow(request))?.deleted_at).not.toBeNull();
  });

  it('a stale snapshot does not undo a newer one', async () => {
    const [request, a, b] = [uuidv7(), uuidv7(), uuidv7()];
    await writer.apply(friendship(request, a, b, 30, 'accepted'));

    expect(await outcome(friendship(request, a, b, 20, 'pending'))).toBe('stale');
    expect((await friendshipRow(request))?.status).toBe('accepted');
  });

  it('the same snapshot twice is stale the second time', async () => {
    const [request, a, b] = [uuidv7(), uuidv7(), uuidv7()];
    const event = friendship(request, a, b, 10, 'pending');
    expect(await outcome(event)).toBe('applied');
    expect(await outcome(event)).toBe('stale');
  });
});
