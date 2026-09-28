import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createTestProfile, sql } from './support.js';

/**
 * The data half of 20260929020000 (D-120): live one-way contacts become
 * pending requests from their owner; a mutual pair becomes one accepted row.
 *
 * The migration already ran when this database was built, before these rows
 * existed, so the test inserts contacts and runs the file **again**. That is
 * also the proof it is re-runnable: every statement is `if not exists` or
 * skips a pair that already has a live row.
 */
const migration = readFileSync(
  fileURLToPath(
    new URL(
      '../../../../supabase/migrations/20260929020000_identity_friend_requests_and_blocks.sql',
      import.meta.url,
    ),
  ),
  'utf8',
);

const rowsBetween = async (a: string, b: string) =>
  sql<{ from_user_id: string; to_user_id: string; status: string; deleted_at: Date | null }[]>`
    select from_user_id, to_user_id, status, deleted_at from identity.friend_requests
     where (from_user_id = ${a} and to_user_id = ${b}) or (from_user_id = ${b} and to_user_id = ${a})`;

describe('migrating contacts to friend requests (D-120)', () => {
  it('one-way → pending outgoing; mutual → one accepted; removed and self → nothing; re-run → no duplicates', async () => {
    const [an, binh, chi, dung] = await Promise.all([
      createTestProfile(),
      createTestProfile(),
      createTestProfile(),
      createTestProfile(),
    ]);
    await sql`insert into identity.contacts (owner_id, contact_id, created_at, deleted_at) values
      (${an.id}, ${binh.id}, '2026-01-01T00:00:00Z', null),
      (${binh.id}, ${an.id}, '2026-01-02T00:00:00Z', null),
      (${an.id}, ${chi.id}, '2026-01-03T00:00:00Z', null),
      (${an.id}, ${dung.id}, '2026-01-04T00:00:00Z', now()),
      (${dung.id}, ${dung.id}, '2026-01-05T00:00:00Z', null)`;

    await sql.unsafe(migration);
    await sql.unsafe(migration);

    const mutual = await rowsBetween(an.id, binh.id);
    expect(mutual).toEqual([
      // From the earlier adder; accepted, because both sides had asked.
      { from_user_id: an.id, to_user_id: binh.id, status: 'accepted', deleted_at: null },
    ]);
    expect(await rowsBetween(an.id, chi.id)).toEqual([
      { from_user_id: an.id, to_user_id: chi.id, status: 'pending', deleted_at: null },
    ]);
    expect(await rowsBetween(an.id, dung.id)).toEqual([]);
    expect(await rowsBetween(dung.id, dung.id)).toEqual([]);
  });
});
