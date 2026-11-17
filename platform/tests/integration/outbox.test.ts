import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { openDatabase, relayOutbox, sql, type OutboxEvent } from '@ott/platform/postgres';

/**
 * `relayOutbox` against real Postgres (D-130), on a throwaway schema shaped
 * like `identity.outbox` so no real service's rows are touched.
 */
const schema = `outbox_test_${randomUUID()
  .replaceAll('-', '')
  .slice(0, 12)
  .replace(/[0-9]/g, (d) => 'abcdefghij'[Number(d)] as string)}`;

const insert = async (
  type: string,
  occurredAt: string,
  publishedAt: string | null = null,
): Promise<string> => {
  const id = randomUUID();
  await sql`
    insert into ${sql(`${schema}.outbox`)} (event_id, type, payload, occurred_at, published_at)
    values (${id}, ${type}, ${JSON.stringify({ eventId: id, type })}::jsonb, ${occurredAt}, ${publishedAt})`;
  return id;
};

const publishedAt = async (id: string): Promise<unknown> => {
  const rows = await sql`select published_at from ${sql(`${schema}.outbox`)} where event_id = ${id}`;
  return rows[0]?.['published_at'];
};

const reset = async (): Promise<void> => {
  await sql`truncate ${sql(`${schema}.outbox`)}`;
};

describe('relayOutbox', () => {
  beforeAll(async () => {
    await sql.unsafe(`create schema ${schema}`);
    await sql.unsafe(`
      create table ${schema}.outbox (
        event_id     uuid        primary key,
        type         text        not null,
        payload      jsonb       not null,
        occurred_at  timestamptz not null,
        published_at timestamptz
      )`);
  });

  afterAll(async () => {
    await sql.unsafe(`drop schema if exists ${schema} cascade`);
  });

  it('publishes unpublished rows in occurred_at order and marks them; a second run publishes nothing', async () => {
    await reset();
    const late = await insert('B', '2026-01-02T00:00:00Z');
    const early = await insert('A', '2026-01-01T00:00:00Z');
    const seen: OutboxEvent[] = [];

    const first = await relayOutbox(sql, schema, async (e) => void seen.push(e));

    expect(first).toEqual({ published: 2 });
    expect(seen.map((e) => e.eventId)).toEqual([early, late]);
    expect(seen[0]?.payload).toEqual({ eventId: early, type: 'A' });
    expect(await publishedAt(early)).not.toBeNull();
    expect(await publishedAt(late)).not.toBeNull();

    const second = await relayOutbox(sql, schema, async (e) => void seen.push(e));
    expect(second).toEqual({ published: 0 });
    expect(seen).toHaveLength(2);
  });

  it('a publish failure on row 2 marks row 1 only, leaves the rest, and rethrows', async () => {
    await reset();
    const one = await insert('A', '2026-01-01T00:00:00Z');
    const two = await insert('B', '2026-01-02T00:00:00Z');
    const three = await insert('C', '2026-01-03T00:00:00Z');
    const boom = new Error('sns down');
    const calls: string[] = [];

    await expect(
      relayOutbox(sql, schema, async (e) => {
        calls.push(e.eventId);
        if (e.eventId === two) throw boom;
      }),
    ).rejects.toBe(boom);

    expect(calls).toEqual([one, two]);
    expect(await publishedAt(one)).not.toBeNull();
    expect(await publishedAt(two)).toBeNull();
    expect(await publishedAt(three)).toBeNull();

    // The next run resumes with what is left, in order.
    const resumed: string[] = [];
    await relayOutbox(sql, schema, async (e) => void resumed.push(e.eventId));
    expect(resumed).toEqual([two, three]);
  });

  it('respects batchSize', async () => {
    await reset();
    await insert('A', '2026-01-01T00:00:00Z');
    await insert('B', '2026-01-02T00:00:00Z');
    expect(await relayOutbox(sql, schema, async () => {}, { batchSize: 1 })).toEqual({ published: 1 });
  });

  it('deletes published rows older than retainDays and keeps newer ones and unpublished ones', async () => {
    await reset();
    const old = await insert(
      'A',
      '2026-01-01T00:00:00Z',
      new Date(Date.now() - 10 * 86_400_000).toISOString(),
    );
    const recent = await insert(
      'B',
      '2026-01-02T00:00:00Z',
      new Date(Date.now() - 1 * 86_400_000).toISOString(),
    );

    await relayOutbox(sql, schema, async () => {}, { retainDays: 7 });

    const rows = await sql`select event_id from ${sql(`${schema}.outbox`)}`;
    const ids = rows.map((r) => r['event_id']);
    expect(ids).toContain(recent);
    expect(ids).not.toContain(old);
  });

  // D-145: the relay is now woken after a write as well as polled, so two runs
  // overlap whenever a burst of writes lands inside one run. `sql` is one
  // connection, so the second run needs a connection of its own to be a real
  // concurrent transaction.
  it('two overlapping runs split the backlog: every event is published exactly once', async () => {
    await reset();
    const ids = [
      await insert('A', '2026-01-01T00:00:00Z'),
      await insert('B', '2026-01-02T00:00:00Z'),
      await insert('C', '2026-01-03T00:00:00Z'),
      await insert('D', '2026-01-04T00:00:00Z'),
    ];
    // A second connection to the same database the shared `sql` already opened.
    const o = sql.options;
    const other = openDatabase(
      `postgresql://${o.user}:${o.pass}@${o.host[0]}:${o.port[0]}/${o.database}`,
    );
    try {
      const first: string[] = [];
      const second: string[] = [];
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let firstHasItsRows!: () => void;
      const firstReading = new Promise<void>((resolve) => (firstHasItsRows = resolve));

      // Run 1 holds its two rows (locked, unpublished) until the gate opens.
      const run1 = relayOutbox(
        sql,
        schema,
        async (e) => {
          first.push(e.eventId);
          firstHasItsRows();
          await gate;
        },
        { batchSize: 2 },
      );
      await firstReading;

      // Run 2 starts while run 1 is mid-publish, and must take the rows run 1 has not.
      const run2 = await relayOutbox(other.sql, schema, async (e) => void second.push(e.eventId), {
        batchSize: 2,
      });
      release();
      const run1Result = await run1;

      expect(run2).toEqual({ published: 2 });
      expect(run1Result).toEqual({ published: 2 });
      expect([...first, ...second].sort()).toEqual([...ids].sort());
      expect(first.filter((id) => second.includes(id))).toEqual([]);
      for (const id of ids) expect(await publishedAt(id)).not.toBeNull();
    } finally {
      await other.sql.end();
    }
  });

  it('rejects a schema name that is not plain', async () => {
    await expect(relayOutbox(sql, 'x; drop table y', async () => {})).rejects.toThrow(/not a schema name/);
  });
});
