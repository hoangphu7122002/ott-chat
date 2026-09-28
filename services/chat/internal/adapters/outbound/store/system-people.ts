import { sql, type SQL } from 'drizzle-orm';
import type { SystemPerson } from '@chat/domain/system-event.js';
import { messages } from './schema.js';

/**
 * QA-3 / QA-5 — the current `identity.profiles` name of every user id a
 * system event names (the actor, `userId`, each of `userIds`), as one `jsonb`
 * array of `{ id, displayName }`, or `NULL` when `event` is `NULL` or nothing
 * resolved.
 *
 * A **correlated subquery**, written once and embedded wherever a message is
 * read — history, `/sync`, search, the conversation list — so every path
 * names people the same way, in the same statement as the page (no N+1). It
 * looks profiles up by primary key, and only for a system row: `event` is
 * `NULL` for everything a user sent.
 *
 * Ids are cast to `uuid` only after matching the uuid shape, so a malformed
 * stored id is skipped rather than failing the read. No `deleted_at` filter:
 * a removed or deleted user still resolves (AGENTS rule 6, NFR-10). Names are
 * never stored in the event (D-121, FR-1.3) — this is where they come from.
 */
export const systemPeopleOf = (event: SQL): SQL<unknown> => sql`(
  select jsonb_agg(jsonb_build_object('id', p.id, 'displayName', p.display_name) order by p.id)
    from identity.profiles p
   where ${event} is not null
     and p.id = any (array(
       select ids.id::uuid
         from (
           select ${event} ->> 'actorId' as id
           union
           select ${event} ->> 'userId'
           union
           select jsonb_array_elements_text(
                    case when jsonb_typeof(${event} -> 'userIds') = 'array'
                         then ${event} -> 'userIds'
                         else '[]'::jsonb end)
         ) ids
        where ids.id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     ))
)`;

/** For a query over `chat.messages` itself. */
export const messageSystemPeopleSql: SQL<unknown> = systemPeopleOf(sql`${messages.systemEvent}`);

/**
 * The `jsonb` array back, shape-checked entry by entry. Anything malformed is
 * dropped, never thrown: a missing name degrades to the client's fallback, it
 * does not take the read down.
 */
export const parseSystemPeople = (value: unknown): SystemPerson[] => {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null) return [];
    const { id, displayName } = entry as Record<string, unknown>;
    return typeof id === 'string' && typeof displayName === 'string' ? [{ id, displayName }] : [];
  });
};
