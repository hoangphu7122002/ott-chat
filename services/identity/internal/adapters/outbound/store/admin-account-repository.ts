import { sql, type SQL } from 'drizzle-orm';
import { err, invalid, notFound, ok, uuidv7, type AppError, type Result } from '@ott/kernel';
import type { Database } from '@ott/platform/postgres';
import type { AdminAccountRepository } from '@identity/application/ports.js';
import type { AdminAccount } from '@identity/domain/admin-account.js';
import type { AdminAuditAction } from '@identity/domain/admin-audit.js';
import type { AccountDeletion } from '@identity/domain/account-deletion.js';
import { knownRoles } from '@identity/domain/role.js';
import { toDeletion } from './account-deletion-repository.js';
import { toStoreError } from './superadmin-guard.js';

/**
 * D-126. Raw SQL over three tables, two of them not identity's own:
 * `auth.users` (read; `banned_until` written) and `identity.profiles` /
 * `identity.account_roles` / `identity.admin_audit`. A lock is `banned_until = now() +
 * 100 years`, which is what makes GoTrue refuse both sign-in and token refresh.
 *
 * Search is accent-insensitive through `extensions.unaccent` (the extension D-123
 * installed). The *immutable wrapper* `chat.unaccent_immutable` is chat's own
 * function and exists to serve an index; a list of admins needs no index, so
 * identity uses the plain STABLE function and does not reach into chat's schema.
 *
 * Ordered by `identity.profiles.created_at` (not null, set by the signup trigger):
 * `auth.users.created_at` is nullable.
 */
const LOCK_FOR = sql`interval '100 years'`;

interface AccountRow {
  readonly id: string;
  readonly email: string;
  readonly display_name: string;
  readonly created_at: string; // ISO, ms
  readonly cursor_ts: string; // ISO, µs — the keyset position
  readonly locked_until: string | null; // ISO, ms; null when not in the future
  readonly deleted: boolean;
  readonly roles: string[];
  // `account_deletions`, left-joined (D-147): `d_user_id` is null when no saga exists.
  readonly d_user_id: string | null;
  readonly d_requested_by: string | null;
  readonly d_reason: string | null;
  readonly d_status: string | null;
  readonly d_steps_done: string[] | null;
  readonly d_steps_failed: unknown;
  readonly d_requested_at: string | null;
  readonly d_completed_at: string | null;
}

const deletionOf = (row: AccountRow): AccountDeletion | null =>
  row.d_user_id === null ||
  row.d_requested_by === null ||
  row.d_status === null ||
  row.d_requested_at === null
    ? null
    : toDeletion({
        user_id: row.d_user_id,
        requested_by: row.d_requested_by,
        reason: row.d_reason,
        status: row.d_status,
        steps_done: row.d_steps_done ?? [],
        steps_failed: row.d_steps_failed,
        requested_at: row.d_requested_at,
        completed_at: row.d_completed_at,
      });

const toAccount = (row: AccountRow): AdminAccount => ({
  userId: row.id,
  email: row.email,
  displayName: row.display_name,
  createdAt: new Date(row.created_at),
  lockedUntil: row.locked_until === null ? null : new Date(row.locked_until),
  deleted: row.deleted,
  isAdmin: row.roles.length > 0,
  roles: knownRoles(row.roles),
  deletion: deletionOf(row),
});

const ISO = (column: string, digits: 'MS' | 'US'): SQL =>
  sql.raw(`to_char(${column} at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.${digits}"Z"')`);

const SELECT = sql`
  select p.id,
         coalesce(u.email, p.email) as email,
         p.display_name,
         ${ISO('p.created_at', 'MS')} as created_at,
         ${ISO('p.created_at', 'US')} as cursor_ts,
         case when u.banned_until > now() then ${ISO('u.banned_until', 'MS')} end as locked_until,
         (p.deleted_at is not null) as deleted,
         coalesce((select array_agg(r.role order by r.role) from identity.account_roles r
                    where r.user_id = p.id and r.revoked_at is null and r.deleted_at is null),
                  '{}') as roles,
         d.user_id as d_user_id, d.requested_by as d_requested_by, d.reason as d_reason,
         d.status as d_status, d.steps_done as d_steps_done, d.steps_failed as d_steps_failed,
         ${ISO('d.requested_at', 'MS')} as d_requested_at, ${ISO('d.completed_at', 'MS')} as d_completed_at
  from identity.profiles p
  -- left join: the sign-in is removed last in a deletion (D-147), and the account
  -- must stay on the list, with its saga, after that.
  left join auth.users u on u.id = p.id
  left join identity.account_deletions d on d.user_id = p.id`;

const CURSOR_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const encodeCursor = (ts: string, id: string): string =>
  Buffer.from(JSON.stringify([ts, id])).toString('base64url');

const decodeCursor = (cursor: string): Result<{ ts: string; id: string }, AppError> => {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (Array.isArray(parsed) && typeof parsed[0] === 'string' && typeof parsed[1] === 'string') {
      const [ts, id] = parsed as [string, string];
      if (CURSOR_TS.test(ts) && UUID.test(id)) return ok({ ts, id });
    }
  } catch {
    // fall through
  }
  return err(invalid('cursor is not valid'));
};

/** `%` and `_` in the admin's search text are literal characters, not wildcards. */
const likePattern = (q: string): string => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export const createAdminAccountRepository = (db: Database): AdminAccountRepository => {
  const act = async (
    action: AdminAuditAction,
    actorId: string,
    targetId: string,
    reason: string | null,
    banned: SQL,
  ): Promise<Result<void, AppError>> => {
    try {
      return await db.transaction(async (tx) => {
        const updated = await tx.execute(
          sql`update auth.users set banned_until = ${banned} where id = ${targetId} returning id`,
        );
        if (updated.length === 0) return err(notFound('user'));
        await tx.execute(
          sql`insert into identity.admin_audit (id, actor_id, action, target_id, reason)
              values (${uuidv7()}, ${actorId}, ${action}, ${targetId}, ${reason})`,
        );
        return ok(undefined);
      });
    } catch (error) {
      return err(toStoreError(action, error));
    }
  };

  return {
    async list(q, limit, cursor) {
      const conditions: SQL[] = [];
      if (q !== null && q.length > 0) {
        const pattern = likePattern(q);
        conditions.push(
          sql`(extensions.unaccent(coalesce(u.email, p.email)) ilike extensions.unaccent(${pattern})
               or extensions.unaccent(p.display_name) ilike extensions.unaccent(${pattern}))`,
        );
      }
      if (cursor !== null) {
        const decoded = decodeCursor(cursor);
        if (!decoded.ok) return decoded;
        conditions.push(
          sql`(p.created_at, p.id) < (${decoded.value.ts}::timestamptz, ${decoded.value.id}::uuid)`,
        );
      }
      const where = conditions.length === 0 ? sql`` : sql` where ${sql.join(conditions, sql` and `)}`;
      try {
        const rows = (await db.execute(
          sql`${SELECT}${where} order by p.created_at desc, p.id desc limit ${limit + 1}`,
        )) as unknown as AccountRow[];
        const page = rows.slice(0, limit);
        const last = page[page.length - 1];
        return ok({
          items: page.map(toAccount),
          nextCursor:
            rows.length > limit && last !== undefined ? encodeCursor(last.cursor_ts, last.id) : null,
        });
      } catch (error) {
        return err(toStoreError('listAdminAccounts', error));
      }
    },

    async find(userId) {
      try {
        const rows = (await db.execute(sql`${SELECT} where p.id = ${userId}`)) as unknown as AccountRow[];
        const row = rows[0];
        return ok(row === undefined ? null : toAccount(row));
      } catch (error) {
        return err(toStoreError('findAdminAccount', error));
      }
    },

    lock: (actorId, targetId, reason) => act('lock', actorId, targetId, reason, sql`now() + ${LOCK_FOR}`),
    unlock: (actorId, targetId) => act('unlock', actorId, targetId, null, sql`null`),
  };
};
