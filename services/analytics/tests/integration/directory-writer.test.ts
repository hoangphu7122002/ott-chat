import { describe, expect, it } from 'vitest';
import { createDirectoryWriter } from '@analytics/adapters/outbound/store/directory-writer.js';
import type { DirectoryEvent } from '@analytics/application/ports.js';
import { db, randomId, sql } from './support.js';

const writer = createDirectoryWriter(db);

const T1 = '2026-09-25T10:00:00.000Z';
const T2 = '2026-09-25T11:00:00.000Z';
const T3 = '2026-09-25T12:00:00.000Z';
const CREATED = '2026-09-01T00:00:00.000Z';

const profile = (
  userId: string,
  occurredAt: string,
  over: { email?: string; displayName?: string; deletedAt?: string | null } = {},
): DirectoryEvent => ({
  type: 'ProfileChanged',
  eventId: randomId(),
  occurredAt,
  userId,
  email: over.email ?? `${userId}@example.test`,
  displayName: over.displayName ?? 'Name',
  avatarUrl: null,
  createdAt: CREATED,
  deletedAt: over.deletedAt ?? null,
});

const admin = (userId: string, occurredAt: string, isAdmin: boolean): DirectoryEvent => ({
  type: 'AdminChanged',
  eventId: randomId(),
  occurredAt,
  userId,
  email: `${userId}@example.test`,
  isAdmin,
});

const conversation = (conversationId: string, occurredAt: string, name: string | null): DirectoryEvent => ({
  type: 'ConversationChanged',
  eventId: randomId(),
  occurredAt,
  conversationId,
  kind: 'group',
  name,
  ownerId: null,
  createdAt: CREATED,
  deletedAt: null,
});

const outcome = async (event: DirectoryEvent): Promise<string> => {
  const result = await writer.apply(event);
  if (!result.ok) throw new Error(`apply failed: ${result.error.message}`);
  return result.value;
};

const userRow = async (id: string) => {
  const rows = await sql`
    select email, display_name, is_admin, profile_at, admin_at from analytics.users where id = ${id}`;
  return rows[0];
};

const conversationRow = async (id: string) => {
  const rows = await sql`select name, kind, source_at from analytics.conversations where id = ${id}`;
  return rows[0];
};

describe('directory writer against real Postgres (D-129)', () => {
  it('inserts a profile', async () => {
    const id = randomId();
    expect(await outcome(profile(id, T1, { displayName: 'First' }))).toBe('applied');
    const row = await userRow(id);
    expect(row?.['display_name']).toBe('First');
    expect(row?.['email']).toBe(`${id}@example.test`);
    expect(row?.['is_admin']).toBe(false);
  });

  it('a newer profile overwrites', async () => {
    const id = randomId();
    await outcome(profile(id, T1, { displayName: 'Old' }));
    expect(await outcome(profile(id, T2, { displayName: 'New' }))).toBe('applied');
    expect((await userRow(id))?.['display_name']).toBe('New');
  });

  it('an older profile is stale and does not overwrite', async () => {
    const id = randomId();
    await outcome(profile(id, T2, { displayName: 'Held' }));
    expect(await outcome(profile(id, T1, { displayName: 'Late' }))).toBe('stale');
    expect((await userRow(id))?.['display_name']).toBe('Held');
  });

  it('an equal-timestamp profile (a duplicate) is stale', async () => {
    const id = randomId();
    await outcome(profile(id, T1));
    expect(await outcome(profile(id, T1, { displayName: 'Dup' }))).toBe('stale');
  });

  it('AdminChanged before ProfileChanged creates the row with null email; the profile fills it and is_admin is kept', async () => {
    const id = randomId();
    expect(await outcome(admin(id, T1, true))).toBe('applied');
    const before = await userRow(id);
    expect(before?.['email']).toBeNull();
    expect(before?.['is_admin']).toBe(true);

    expect(await outcome(profile(id, T2, { displayName: 'Filled' }))).toBe('applied');
    const after = await userRow(id);
    expect(after?.['email']).toBe(`${id}@example.test`);
    expect(after?.['display_name']).toBe('Filled');
    expect(after?.['is_admin']).toBe(true);
  });

  it('a newer AdminChanged revokes admin; an older one does not', async () => {
    const id = randomId();
    await outcome(admin(id, T2, true));
    expect(await outcome(admin(id, T1, false))).toBe('stale');
    expect((await userRow(id))?.['is_admin']).toBe(true);
    expect(await outcome(admin(id, T3, false))).toBe('applied');
    expect((await userRow(id))?.['is_admin']).toBe(false);
  });

  it('two clocks: a later AdminChanged does not block a ProfileChanged newer than the held profile', async () => {
    const id = randomId();
    await outcome(profile(id, T1, { displayName: 'P1' }));
    await outcome(admin(id, T3, true));
    // T2 is older than the admin change but newer than the held profile.
    expect(await outcome(profile(id, T2, { displayName: 'P2' }))).toBe('applied');
    const row = await userRow(id);
    expect(row?.['display_name']).toBe('P2');
    expect(row?.['is_admin']).toBe(true);
  });

  it('two clocks: a later ProfileChanged does not block an AdminChanged newer than the held admin state', async () => {
    const id = randomId();
    await outcome(admin(id, T1, false));
    await outcome(profile(id, T3));
    expect(await outcome(admin(id, T2, true))).toBe('applied');
    expect((await userRow(id))?.['is_admin']).toBe(true);
  });

  it('inserts a conversation', async () => {
    const id = randomId();
    expect(await outcome(conversation(id, T1, 'Team'))).toBe('applied');
    expect((await conversationRow(id))?.['name']).toBe('Team');
  });

  it('a newer ConversationChanged renames', async () => {
    const id = randomId();
    await outcome(conversation(id, T1, 'Team'));
    expect(await outcome(conversation(id, T2, 'Crew'))).toBe('applied');
    expect((await conversationRow(id))?.['name']).toBe('Crew');
  });

  it('an older or equal ConversationChanged is stale and does not overwrite', async () => {
    const id = randomId();
    await outcome(conversation(id, T2, 'Held'));
    expect(await outcome(conversation(id, T1, 'Late'))).toBe('stale');
    expect(await outcome(conversation(id, T2, 'Dup'))).toBe('stale');
    expect((await conversationRow(id))?.['name']).toBe('Held');
  });
});
