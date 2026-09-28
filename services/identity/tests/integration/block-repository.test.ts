import { describe, expect, it } from 'vitest';
import { createBlockRepository } from '@identity/adapters/outbound/store/block-repository.js';
import { createTestProfile, db, sql } from './support.js';

const repository = createBlockRepository(db);

const pair = async () => ({ a: (await createTestProfile()).id, b: (await createTestProfile()).id });

const rowCount = async (blocker: string, blocked: string): Promise<number> => {
  const rows = await sql<{ count: string }[]>`
    select count(*)::text as count from identity.blocks where blocker_id = ${blocker} and blocked_id = ${blocked}`;
  return Number(rows[0]?.count ?? '0');
};

describe('the block repository (D-120)', () => {
  it('blocks in one direction: `has` is directed, `existsBetween` is not', async () => {
    const { a, b } = await pair();
    await repository.block(a, b, new Date());

    const ab = await repository.has(a, b);
    const ba = await repository.has(b, a);
    const between = await repository.existsBetween(b, a);
    expect(ab.ok && ab.value).toBe(true);
    expect(ba.ok && ba.value).toBe(false);
    expect(between.ok && between.value).toBe(true);
  });

  it('is idempotent: blocking twice leaves one row and keeps the first date', async () => {
    const { a, b } = await pair();
    await repository.block(a, b, new Date('2026-01-01T00:00:00Z'));
    await repository.block(a, b, new Date('2026-02-01T00:00:00Z'));

    expect(await rowCount(a, b)).toBe(1);
    const listed = await repository.list(a);
    expect(listed.ok && listed.value.map((x) => x.createdAt.toISOString())).toEqual([
      '2026-01-01T00:00:00.000Z',
    ]);
  });

  it('unblock soft-deletes (NFR-10); a re-block revives the same row with a new date', async () => {
    const { a, b } = await pair();
    await repository.block(a, b, new Date('2026-01-01T00:00:00Z'));
    await repository.unblock(a, b, new Date());

    const after = await repository.existsBetween(a, b);
    expect(after.ok && after.value).toBe(false);
    const listed = await repository.list(a);
    expect(listed.ok && listed.value).toEqual([]);
    expect(await rowCount(a, b)).toBe(1);

    await repository.block(a, b, new Date('2026-03-01T00:00:00Z'));
    const revived = await repository.list(a);
    expect(revived.ok && revived.value.map((x) => x.createdAt.toISOString())).toEqual([
      '2026-03-01T00:00:00.000Z',
    ]);
    expect(await rowCount(a, b)).toBe(1);
  });

  it('unblocking someone never blocked succeeds', async () => {
    const { a, b } = await pair();
    expect((await repository.unblock(a, b, new Date())).ok).toBe(true);
  });
});
