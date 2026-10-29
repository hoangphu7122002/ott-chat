import { afterEach, describe, expect, it } from 'vitest';
import { createRegistrationsReader } from '@analytics/adapters/outbound/store/statistics-reader.js';
import { db, deleteProfile, insertProfile, randomId } from './support.js';

/**
 * `registrationsPerDay` (FR-6.6) against `analytics.users`, analytics' copy of the profiles (D-129).
 * Dated in 2030 — far from anything `now()` mints elsewhere in this shared
 * database — so this suite never counts a row another service's tests
 * inserted, and every id is deleted afterward so a re-run starts clean
 * (D-90, same reasoning as `support.ts#insertProfile`'s docstring).
 */
const reader = createRegistrationsReader(db);

describe('the statistics reader: registrationsPerDay', () => {
  const insertedIds: string[] = [];

  afterEach(async () => {
    while (insertedIds.length > 0) {
      const id = insertedIds.pop();
      if (id !== undefined) await deleteProfile(id);
    }
  });

  const track = async (
    id: string,
    createdAt: string,
    options?: { readonly deleted?: boolean },
  ): Promise<void> => {
    await insertProfile(id, createdAt, options);
    insertedIds.push(id);
  };

  it('counts registrations per UTC day, grouped, over the requested range', async () => {
    await track(randomId(), '2030-03-10T08:00:00.000Z');
    await track(randomId(), '2030-03-10T23:59:59.000Z');
    await track(randomId(), '2030-03-11T00:00:00.000Z');

    const result = await reader.registrationsPerDay({ from: '2030-03-10', to: '2030-03-11' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([...result.value].sort((a, b) => a.day.localeCompare(b.day))).toEqual([
      { day: '2030-03-10', count: 2 },
      { day: '2030-03-11', count: 1 },
    ]);
  });

  it("buckets by the UTC day, not the session's local date, at the day boundary", async () => {
    // 2030-03-12T00:00:00Z is still 2030-03-11 in a session that (mis)reads
    // this in a negative-UTC-offset timezone — the exact drift this
    // ticket's "watch out" warns about. Asserting it lands on 03-12 proves
    // the query casts the same way `domain/day.ts` does, not by accident.
    await track(randomId(), '2030-03-12T00:00:00.000Z');

    const result = await reader.registrationsPerDay({ from: '2030-03-12', to: '2030-03-12' });

    expect(result).toEqual({ ok: true, value: [{ day: '2030-03-12', count: 1 }] });
  });

  it('excludes a registration outside the requested range', async () => {
    await track(randomId(), '2030-04-01T12:00:00.000Z');
    await track(randomId(), '2030-04-05T12:00:00.000Z');

    const result = await reader.registrationsPerDay({ from: '2030-04-02', to: '2030-04-04' });

    expect(result).toEqual({ ok: true, value: [] });
  });

  it('counts a soft-deleted profile — it still registered that day (NFR-10)', async () => {
    await track(randomId(), '2030-05-01T09:00:00.000Z', { deleted: true });

    const result = await reader.registrationsPerDay({ from: '2030-05-01', to: '2030-05-01' });

    expect(result).toEqual({ ok: true, value: [{ day: '2030-05-01', count: 1 }] });
  });

  it("returns no row for a day with no registrations — gap-filling is the use case's job, not this adapter's", async () => {
    const result = await reader.registrationsPerDay({ from: '2030-06-01', to: '2030-06-01' });

    expect(result).toEqual({ ok: true, value: [] });
  });
});
