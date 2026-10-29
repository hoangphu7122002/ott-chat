import type { Sql } from './client.js';

/**
 * The transactional outbox, read side (D-130).
 *
 * A service that publishes state other services keep a copy of writes the event
 * into `<schema>.outbox` **in the same transaction** as the change — a trigger
 * does it, so no code path can change the row and forget the event. This relay
 * is the other half: it reads what has not been published, hands each event to
 * `publish`, and marks it.
 *
 * Delivery is at-least-once. A crash between publishing and marking publishes
 * again next run, which is why every event carried this way is a full snapshot
 * applied newest-wins: receiving it twice changes nothing.
 */
export interface OutboxEvent {
  readonly eventId: string;
  readonly type: string;
  /** The whole event, envelope included — what is published, verbatim. */
  readonly payload: Readonly<Record<string, unknown>>;
}

export type PublishOutboxEvent = (event: OutboxEvent) => Promise<void>;

export interface RelayOptions {
  readonly batchSize?: number;
  /** Published rows older than this are deleted; the outbox is not an archive. */
  readonly retainDays?: number;
}

const SCHEMA = /^[a-z_]+$/;

export async function relayOutbox(
  sql: Sql,
  schema: string,
  publish: PublishOutboxEvent,
  { batchSize = 100, retainDays = 7 }: RelayOptions = {},
): Promise<{ readonly published: number }> {
  if (!SCHEMA.test(schema)) throw new Error(`relayOutbox: not a schema name: ${schema}`);
  const outbox = sql(`${schema}.outbox`);
  let failure: unknown;

  const published = await sql.begin(async (tx) => {
    // `skip locked`: two overlapping runs split the backlog instead of
    // publishing the same rows twice.
    const rows = await tx<{ event_id: string; type: string; payload: Record<string, unknown> }[]>`
      select event_id, type, payload
        from ${outbox}
       where published_at is null
       order by occurred_at
       limit ${batchSize}
         for update skip locked`;

    const done: string[] = [];
    for (const row of rows) {
      try {
        await publish({ eventId: row.event_id, type: row.type, payload: row.payload });
        done.push(row.event_id);
      } catch (cause) {
        // Stop at the first failure so order is kept for what remains; mark
        // what did go out, and report the failure after the commit.
        failure = cause;
        break;
      }
    }

    if (done.length > 0) {
      await tx`update ${outbox} set published_at = now() where event_id = any(${done}::uuid[])`;
    }
    await tx`delete from ${outbox}
              where published_at < now() - make_interval(days => ${retainDays})`;
    return done.length;
  });

  if (failure !== undefined) throw failure;
  return { published };
}
