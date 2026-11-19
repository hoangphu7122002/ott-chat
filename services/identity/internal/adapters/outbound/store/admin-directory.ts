import { sql, type SQL } from 'drizzle-orm';
import { err, invalid, notFound, ok, uuidv7, type AppError, type Result } from '@ott/kernel';
import type { Database } from '@ott/platform/postgres';
import type { AdminDirectory } from '@identity/application/ports.js';
import {
  isRoleAuditAction,
  ROLE_AUDIT_ACTIONS,
  type AdminAuditAction,
  type RoleAuditAction,
  type RoleAuditEntry,
} from '@identity/domain/admin-audit.js';
import {
  toAdminEntry,
  type AdminEntry,
  type AdminGrant,
  type RoleGrant,
} from '@identity/domain/admin-roster.js';
import {
  checkRoleChange,
  isRoleName,
  knownRoles,
  isSuperadmin,
  manageableRoles,
  SUPERADMIN_PROTECTED,
  superadminProtected,
} from '@identity/domain/role.js';
import { toStoreError } from './superadmin-guard.js';

/**
 * D-125, D-154, D-161. A live row in `identity.account_roles` (revoked_at and
 * deleted_at null) is a role held; revoking sets `revoked_at`, granting again
 * adds a new row. Raw SQL: the reads join `auth.users` (not identity's table).
 * `identity.admins` is legacy and not touched here.
 *
 * The database backs every rule about a superadmin with triggers (migration
 * 20261119120000); a refusal from them maps to CONFLICT `SUPERADMIN_PROTECTED`.
 */
interface GrantRow {
  readonly id: string;
  readonly email: string;
  readonly display_name: string;
  readonly role: string;
  readonly since: string; // ISO, ms
  readonly granted_by_email: string | null;
}

const GRANT_SELECT = sql`
  select r.user_id as id,
         coalesce(u.email, p.email, '') as email,
         coalesce(p.display_name, u.email, '') as display_name,
         r.role,
         to_char(r.granted_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as since,
         (select coalesce(gu.email, gp.email)
            from identity.profiles gp
            left join auth.users gu on gu.id = gp.id
           where gp.id = r.granted_by) as granted_by_email
  from identity.account_roles r
  left join identity.profiles p on p.id = r.user_id
  left join auth.users u on u.id = r.user_id
  where r.revoked_at is null and r.deleted_at is null`;

const ORDER = sql`order by r.granted_at, r.user_id, r.role`;

/** Groups grant rows by person, in the order they first appear. Unknown role names are dropped. */
const toEntries = (rows: readonly GrantRow[]): AdminEntry[] => {
  const people = new Map<string, { person: GrantRow; grants: RoleGrant[] }>();
  for (const row of rows) {
    if (!isRoleName(row.role)) continue;
    const grant: RoleGrant = {
      role: row.role,
      since: new Date(row.since),
      grantedByEmail: row.granted_by_email,
    };
    const seen = people.get(row.id);
    if (seen === undefined) people.set(row.id, { person: row, grants: [grant] });
    else seen.grants.push(grant);
  }
  const entries: AdminEntry[] = [];
  for (const { person, grants } of people.values()) {
    const entry = toAdminEntry(
      { userId: person.id, email: person.email, displayName: person.display_name },
      grants,
    );
    if (entry !== null) entries.push(entry);
  }
  return entries;
};

interface AuditRow {
  readonly id: string;
  readonly action: string;
  readonly role: string | null;
  readonly actor_id: string;
  readonly target_id: string;
  readonly reason: string | null;
  readonly at: string; // ISO, ms
  readonly cursor_ts: string; // ISO, µs — the keyset position
  readonly actor_email: string | null;
  readonly target_email: string | null;
}

const toAuditEntry = (row: AuditRow & { readonly action: RoleAuditAction }): RoleAuditEntry => ({
  id: row.id,
  at: new Date(row.at),
  action: row.action,
  role: row.role,
  actorId: row.actor_id,
  actorEmail: row.actor_email,
  targetId: row.target_id,
  targetEmail: row.target_email,
  reason: row.reason,
});

const CURSOR_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const encodeAuditCursor = (ts: string, id: string): string =>
  Buffer.from(JSON.stringify([ts, id])).toString('base64url');

const decodeAuditCursor = (cursor: string): Result<{ ts: string; id: string }, AppError> => {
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

export const createAdminDirectory = (db: Database): AdminDirectory => {
  type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

  const audit = (
    tx: Tx | Database,
    action: AdminAuditAction,
    actorId: string,
    targetId: string,
    role: string | null,
    reason: string | null,
  ) =>
    tx.execute(
      sql`insert into identity.admin_audit (id, actor_id, action, target_id, reason, role)
          values (${uuidv7()}, ${actorId}, ${action}, ${targetId}, ${reason}, ${role})`,
    );

  const entryOf = async (tx: Tx, userId: string): Promise<AdminEntry | null> => {
    const rows = (await tx.execute(
      sql`${GRANT_SELECT} and r.user_id = ${userId} ${ORDER}`,
    )) as unknown as GrantRow[];
    return toEntries(rows)[0] ?? null;
  };

  /** The target's live role names, locked until the transaction ends. */
  const lockRolesOf = async (tx: Tx, userId: string): Promise<string[]> => {
    const rows = (await tx.execute(
      sql`select role from identity.account_roles
          where user_id = ${userId} and revoked_at is null and deleted_at is null
          order by role for update`,
    )) as unknown as { role: string }[];
    return rows.map((r) => r.role);
  };

  return {
    async rolesOf(userId) {
      try {
        const rows = (await db.execute(
          sql`select role from identity.account_roles
              where user_id = ${userId} and revoked_at is null and deleted_at is null`,
        )) as unknown as { role: string }[];
        return ok(knownRoles(rows.map((r) => r.role)));
      } catch (error) {
        return err(toStoreError('rolesOf', error));
      }
    },

    async list() {
      try {
        const rows = (await db.execute(sql`${GRANT_SELECT} ${ORDER}`)) as unknown as GrantRow[];
        return ok(toEntries(rows));
      } catch (error) {
        return err(toStoreError('listAdmins', error));
      }
    },

    async grant({ actorId, actorRoles, role, email }) {
      try {
        return await db.transaction(async (tx): Promise<Result<AdminGrant, AppError>> => {
          const accounts = (await tx.execute(
            sql`select p.id
                from identity.profiles p
                left join auth.users u on u.id = p.id
                where p.deleted_at is null and lower(coalesce(u.email, p.email)) = ${email}
                order by p.created_at, p.id
                limit 1`,
          )) as unknown as { id: string }[];
          const account = accounts[0];
          if (account === undefined) return err(notFound('account'));

          const held = await lockRolesOf(tx, account.id);
          const allowed = checkRoleChange({
            actorId,
            actorRoles,
            targetId: account.id,
            targetRoles: knownRoles(held),
            role,
          });
          if (!allowed.ok) {
            if (allowed.error.detail?.['reason'] === SUPERADMIN_PROTECTED) {
              await audit(tx, 'refused', actorId, account.id, role, `grant_role:${role}`);
            }
            return allowed;
          }

          let changed = false;
          if (!held.includes(role)) {
            // A grant racing this one for the same role meets the unique index and does nothing.
            const inserted = await tx.execute(
              sql`insert into identity.account_roles (id, user_id, role, granted_by)
                  values (${uuidv7()}, ${account.id}, ${role}, ${actorId})
                  on conflict (user_id, role) where revoked_at is null and deleted_at is null
                  do nothing returning id`,
            );
            changed = inserted.length > 0;
          }
          if (changed) await audit(tx, 'grant_role', actorId, account.id, role, null);

          const admin = await entryOf(tx, account.id);
          if (admin === null) return err(notFound('administrator'));
          return ok({ admin, alreadyAdmin: !changed });
        });
      } catch (error) {
        return err(toStoreError('grantRole', error));
      }
    },

    async revoke({ actorId, actorRoles, role, targetId }) {
      try {
        return await db.transaction(async (tx): Promise<Result<void, AppError>> => {
          const held = await lockRolesOf(tx, targetId);
          const allowed = checkRoleChange({
            actorId,
            actorRoles,
            targetId,
            targetRoles: knownRoles(held),
            role,
          });
          if (!allowed.ok) {
            if (allowed.error.detail?.['reason'] === SUPERADMIN_PROTECTED) {
              await audit(tx, 'refused', actorId, targetId, role, `revoke_role:${role}`);
            }
            return allowed;
          }
          if (!held.includes(role)) return err(notFound('role'));
          await tx.execute(
            sql`update identity.account_roles set revoked_at = now()
                where user_id = ${targetId} and role = ${role}
                  and revoked_at is null and deleted_at is null`,
          );
          await audit(tx, 'revoke_role', actorId, targetId, role, null);
          return ok(undefined);
        });
      } catch (error) {
        return err(toStoreError('revokeRole', error));
      }
    },

    async setRoles({ actorId, actorRoles, targetId, roles }) {
      try {
        return await db.transaction(async (tx): Promise<Result<AdminEntry | null, AppError>> => {
          const live = (await tx.execute(
            sql`select 1 from identity.profiles where id = ${targetId} and deleted_at is null`,
          )) as unknown as unknown[];
          if (live.length === 0) return err(notFound('account'));

          const held = await lockRolesOf(tx, targetId);
          const targetRoles = knownRoles(held);
          const manageable = manageableRoles(actorRoles);
          const toGrant = manageable.filter((r) => roles.includes(r) && !held.includes(r));
          const toRevoke = manageable.filter((r) => !roles.includes(r) && held.includes(r));
          // A superadmin is refused even when nothing would change: no edit of one is accepted.
          if (isSuperadmin(targetRoles)) {
            await audit(tx, 'refused', actorId, targetId, null, 'set_roles');
            return err(superadminProtected('changed'));
          }
          // Every change is checked against the roles as they were, before any of them.
          for (const role of [...toGrant, ...toRevoke]) {
            const allowed = checkRoleChange({ actorId, actorRoles, targetId, targetRoles, role });
            if (!allowed.ok) {
              if (allowed.error.detail?.['reason'] === SUPERADMIN_PROTECTED) {
                await audit(tx, 'refused', actorId, targetId, role, `set_roles:${role}`);
              }
              return allowed;
            }
          }
          for (const role of toGrant) {
            const inserted = await tx.execute(
              sql`insert into identity.account_roles (id, user_id, role, granted_by)
                  values (${uuidv7()}, ${targetId}, ${role}, ${actorId})
                  on conflict (user_id, role) where revoked_at is null and deleted_at is null
                  do nothing returning id`,
            );
            if (inserted.length > 0) await audit(tx, 'grant_role', actorId, targetId, role, null);
          }
          for (const role of toRevoke) {
            await tx.execute(
              sql`update identity.account_roles set revoked_at = now()
                  where user_id = ${targetId} and role = ${role}
                    and revoked_at is null and deleted_at is null`,
            );
            await audit(tx, 'revoke_role', actorId, targetId, role, null);
          }
          return ok(await entryOf(tx, targetId));
        });
      } catch (error) {
        return err(toStoreError('setRoles', error));
      }
    },

    async roleAudit(limit, cursor) {
      const conditions: SQL[] = [
        sql`a.action in (${sql.join(
          ROLE_AUDIT_ACTIONS.map((action) => sql`${action}`),
          sql`, `,
        )})`,
      ];
      if (cursor !== null) {
        const decoded = decodeAuditCursor(cursor);
        if (!decoded.ok) return decoded;
        conditions.push(
          sql`(a.created_at, a.id) < (${decoded.value.ts}::timestamptz, ${decoded.value.id}::uuid)`,
        );
      }
      try {
        const rows = (await db.execute(sql`
          select a.id, a.action, a.role, a.actor_id, a.target_id, a.reason,
                 to_char(a.created_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as at,
                 to_char(a.created_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_ts,
                 (select coalesce(u.email, p.email) from identity.profiles p
                    left join auth.users u on u.id = p.id where p.id = a.actor_id) as actor_email,
                 (select coalesce(u.email, p.email) from identity.profiles p
                    left join auth.users u on u.id = p.id where p.id = a.target_id) as target_email
          from identity.admin_audit a
          where ${sql.join(conditions, sql` and `)}
          order by a.created_at desc, a.id desc
          limit ${limit + 1}`)) as unknown as AuditRow[];
        const page = rows.slice(0, limit);
        const last = page[page.length - 1];
        return ok({
          items: page
            .filter((row): row is AuditRow & { action: RoleAuditAction } => isRoleAuditAction(row.action))
            .map(toAuditEntry),
          nextCursor:
            rows.length > limit && last !== undefined ? encodeAuditCursor(last.cursor_ts, last.id) : null,
        });
      } catch (error) {
        return err(toStoreError('roleAudit', error));
      }
    },

    async auditRefusal(actorId, targetId, attempted) {
      try {
        await audit(db, 'refused', actorId, targetId, null, attempted);
        return ok(undefined);
      } catch (error) {
        return err(toStoreError('auditRefusal', error));
      }
    },
  };
};
