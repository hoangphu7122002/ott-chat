import { and, eq, isNull, sql } from 'drizzle-orm';
import { err, notFound, ok, uuidv7, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { AdminDirectory } from '@identity/application/ports.js';
import type { AdminAuditAction } from '@identity/domain/admin-audit.js';
import { checkRevocation, type AdminEntry } from '@identity/domain/admin-roster.js';
import { admins } from './schema.js';

/**
 * D-125, D-154. A live row in `identity.admins` makes an admin; revoking sets
 * `deleted_at` (NFR-10). The reads and the two writes are raw SQL because they
 * join `auth.users` (not identity's table) and `identity.admin_audit`.
 */
interface EntryRow {
  readonly id: string;
  readonly email: string;
  readonly display_name: string;
  readonly since: string; // ISO, ms
  readonly granted_by_email: string | null;
}

const toEntry = (row: EntryRow): AdminEntry => ({
  userId: row.id,
  email: row.email,
  displayName: row.display_name,
  since: new Date(row.since),
  grantedByEmail: row.granted_by_email,
});

/**
 * The latest `grant` audit row of this grant (`g.created_at >= a.created_at`
 * ignores an older grant that was revoked and then re-added by hand) names who
 * granted it. An admin written by psql or the seed has none: `null`.
 */
const ENTRY_SELECT = sql`
  select a.user_id as id,
         coalesce(u.email, a.email) as email,
         coalesce(p.display_name, a.email) as display_name,
         to_char(a.created_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as since,
         (select coalesce(gu.email, gp.email)
            from identity.admin_audit g
            left join auth.users gu on gu.id = g.actor_id
            left join identity.profiles gp on gp.id = g.actor_id
           where g.target_id = a.user_id and g.action = 'grant' and g.created_at >= a.created_at
           order by g.created_at desc, g.id desc
           limit 1) as granted_by_email
  from identity.admins a
  left join identity.profiles p on p.id = a.user_id
  left join auth.users u on u.id = a.user_id
  where a.deleted_at is null`;

const ORDER = sql`order by a.created_at, a.user_id`;

export const createAdminDirectory = (db: Database): AdminDirectory => {
  type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

  const audit = (tx: Tx, action: AdminAuditAction, actorId: string, targetId: string) =>
    tx.execute(
      sql`insert into identity.admin_audit (id, actor_id, action, target_id, reason)
          values (${uuidv7()}, ${actorId}, ${action}, ${targetId}, null)`,
    );

  const entryOf = async (tx: Tx, userId: string): Promise<AdminEntry | null> => {
    const rows = (await tx.execute(sql`${ENTRY_SELECT} and a.user_id = ${userId}`)) as unknown as EntryRow[];
    const row = rows[0];
    return row === undefined ? null : toEntry(row);
  };

  return {
    async isAdmin(userId: string): Promise<Result<boolean, AppError>> {
      try {
        const rows = await db
          .select({ userId: admins.userId })
          .from(admins)
          .where(and(eq(admins.userId, userId), isNull(admins.deletedAt)))
          .limit(1);
        return ok(rows.length > 0);
      } catch (error) {
        return err(toAppError('isAdmin', error));
      }
    },

    async list() {
      try {
        const rows = (await db.execute(sql`${ENTRY_SELECT} ${ORDER}`)) as unknown as EntryRow[];
        return ok(rows.map(toEntry));
      } catch (error) {
        return err(toAppError('listAdmins', error));
      }
    },

    async grant(actorId, email) {
      try {
        return await db.transaction(async (tx) => {
          const accounts = (await tx.execute(
            sql`select p.id, coalesce(u.email, p.email) as email
                from identity.profiles p
                left join auth.users u on u.id = p.id
                where p.deleted_at is null and lower(coalesce(u.email, p.email)) = ${email}
                order by p.created_at, p.id
                limit 1`,
          )) as unknown as { id: string; email: string }[];
          const account = accounts[0];
          if (account === undefined) return err(notFound('account'));

          // The row is locked so two grants of the same person cannot both audit.
          const existing = (await tx.execute(
            sql`select deleted_at is null as live from identity.admins
                where user_id = ${account.id} for update`,
          )) as unknown as { live: boolean }[];
          const row = existing[0];

          let changed: boolean;
          if (row === undefined) {
            const inserted = await tx.execute(
              sql`insert into identity.admins (user_id, email) values (${account.id}, ${account.email})
                  on conflict (user_id) do nothing returning user_id`,
            );
            changed = inserted.length > 0;
          } else if (row.live) {
            changed = false;
          } else {
            await tx.execute(
              sql`update identity.admins
                  set deleted_at = null, created_at = now(), email = ${account.email}
                  where user_id = ${account.id}`,
            );
            changed = true;
          }
          if (changed) await audit(tx, 'grant', actorId, account.id);

          const admin = await entryOf(tx, account.id);
          if (admin === null) return err(notFound('administrator'));
          return ok({ admin, alreadyAdmin: !changed });
        });
      } catch (error) {
        return err(toAppError('grantAdmin', error));
      }
    },

    async revoke(actorId, targetId) {
      try {
        return await db.transaction(async (tx) => {
          // Every live row, locked in a fixed order: a second revocation waits here
          // and then counts what the first left, instead of both seeing two admins.
          const live = (await tx.execute(
            sql`select user_id from identity.admins where deleted_at is null order by user_id for update`,
          )) as unknown as { user_id: string }[];
          const allowed = checkRevocation({
            actorId,
            targetId,
            liveAdminIds: live.map((r) => r.user_id),
          });
          if (!allowed.ok) return allowed;
          await tx.execute(
            sql`update identity.admins set deleted_at = now()
                where user_id = ${targetId} and deleted_at is null`,
          );
          await audit(tx, 'revoke', actorId, targetId);
          return ok(undefined);
        });
      } catch (error) {
        return err(toAppError('revokeAdmin', error));
      }
    },
  };
};
