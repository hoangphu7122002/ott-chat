import { sql, type SQL } from 'drizzle-orm';
import { err, notFound, ok, uuidv7 } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { AccountDeletionRepository } from '@identity/application/ports.js';
import { toStoreError } from './superadmin-guard.js';
import {
  anonymisedEmail,
  applyStepReport,
  DELETED_USER_NAME,
  isDeletionStatus,
  isDeletionStep,
  redrive,
  type AccountDeletion,
  type DeletionStep,
} from '@identity/domain/account-deletion.js';

/**
 * D-147. The saga's state is `identity.account_deletions`; the way the other
 * services hear of it is `identity.outbox`, written **in the same transaction**
 * as the request (D-130), so an account is never marked deleted without the
 * event that makes the rest follow.
 *
 * Raw SQL, because two of the tables are not identity's own: `auth.users` has
 * `banned_until` written (as D-126's lock does, so sign-in and token refresh
 * stop) and the row **removed** last. Identity owns authentication in this
 * system (FR-1), so it is the one service allowed to touch `auth`.
 *
 * Soft deletes only for identity's own tables (NFR-10): the profile stays, as
 * "Deleted user", so a reference to it still resolves.
 */
const LOCK_FOR = sql`interval '100 years'`;

export interface DeletionRow {
  readonly user_id: string;
  readonly requested_by: string;
  readonly reason: string | null;
  readonly status: string;
  readonly steps_done: string[];
  readonly steps_failed: unknown;
  readonly requested_at: string;
  readonly completed_at: string | null;
}

const ISO = (column: string): SQL =>
  sql.raw(`to_char(${column} at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`);

/** Every column of `account_deletions` the domain reads, timestamps as ISO text. */
const COLUMNS = sql`user_id, requested_by, reason, status, steps_done, steps_failed,
  ${ISO('requested_at')} as requested_at, ${ISO('completed_at')} as completed_at`;

const failuresOf = (raw: unknown): Partial<Record<DeletionStep, string>> => {
  const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const failed: Partial<Record<DeletionStep, string>> = {};
  if (typeof parsed === 'object' && parsed !== null) {
    for (const [step, reason] of Object.entries(parsed)) {
      if (isDeletionStep(step) && typeof reason === 'string') failed[step] = reason;
    }
  }
  return failed;
};

export const toDeletion = (row: DeletionRow): AccountDeletion => ({
  userId: row.user_id,
  requestedBy: row.requested_by,
  reason: row.reason,
  status: isDeletionStatus(row.status) ? row.status : 'pending',
  stepsDone: row.steps_done.filter(isDeletionStep),
  stepsFailed: failuresOf(row.steps_failed),
  requestedAt: new Date(row.requested_at),
  completedAt: row.completed_at === null ? null : new Date(row.completed_at),
});

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

const selectForUpdate = async (tx: Tx, userId: string): Promise<AccountDeletion | null> => {
  const rows = (await tx.execute(
    sql`select ${COLUMNS} from identity.account_deletions where user_id = ${userId} for update`,
  )) as unknown as DeletionRow[];
  const row = rows[0];
  return row === undefined ? null : toDeletion(row);
};

const writeProgress = async (tx: Tx, deletion: AccountDeletion): Promise<void> => {
  await tx.execute(
    sql`update identity.account_deletions
           set status = ${deletion.status},
               steps_done = ${`{${deletion.stepsDone.join(',')}}`}::text[],
               steps_failed = ${JSON.stringify(deletion.stepsFailed)}::jsonb,
               blocked_reason = null
         where user_id = ${deletion.userId}`,
  );
};

/** The `AccountDeleted` event, in the same shape the outbox triggers write (D-130). */
const emitAccountDeleted = async (tx: Tx, userId: string): Promise<void> => {
  const eventId = uuidv7();
  await tx.execute(
    sql`insert into identity.outbox (event_id, type, payload, occurred_at)
        values (${eventId}, 'AccountDeleted',
                jsonb_build_object('type', 'AccountDeleted', 'eventId', ${eventId}::text,
                                   'occurredAt', clock_timestamp(), 'userId', ${userId}::text),
                clock_timestamp())`,
  );
};

export const createAccountDeletionRepository = (db: Database): AccountDeletionRepository => ({
  async request(input) {
    try {
      return await db.transaction(async (tx) => {
        const known = await tx.execute(sql`select 1 from identity.profiles where id = ${input.targetId}`);
        if (known.length === 0) return err(notFound('user'));

        const at = input.now.toISOString();
        const existing = await selectForUpdate(tx, input.targetId);
        if (existing !== null) {
          // The saga already exists. An admin sending it again re-drives an unfinished one.
          if (input.auditedActorId !== null)
            await audit(tx, input.auditedActorId, input.targetId, input.reason);
          if (!input.redrive || existing.status === 'completed') return ok(existing);
          const driven = redrive(existing);
          await writeProgress(tx, driven);
          await emitAccountDeleted(tx, input.targetId);
          return ok(driven);
        }

        // 1. identity's own rows, soft-deleted and anonymised.
        await tx.execute(
          sql`update identity.profiles
                 set deleted_at = ${at}::timestamptz,
                     display_name = ${DELETED_USER_NAME},
                     email = ${anonymisedEmail(input.targetId)},
                     avatar_url = null,
                     cover_url = null
               where id = ${input.targetId}`,
        );
        await tx.execute(
          sql`update identity.contacts set deleted_at = ${at}::timestamptz
               where (owner_id = ${input.targetId} or contact_id = ${input.targetId}) and deleted_at is null`,
        );
        await tx.execute(
          sql`update identity.friend_requests set deleted_at = ${at}::timestamptz
               where (from_user_id = ${input.targetId} or to_user_id = ${input.targetId}) and deleted_at is null`,
        );
        await tx.execute(
          sql`update identity.blocks set deleted_at = ${at}::timestamptz
               where (blocker_id = ${input.targetId} or blocked_id = ${input.targetId}) and deleted_at is null`,
        );
        // D-175: the friend QR dies with the account, so the link resolves to nobody.
        await tx.execute(
          sql`update identity.friend_qr_tokens set deleted_at = ${at}::timestamptz
               where user_id = ${input.targetId} and deleted_at is null`,
        );
        // 2. sign-in stops: GoTrue refuses a password grant and a refresh for a banned user (D-126).
        await tx.execute(
          sql`update auth.users set banned_until = now() + ${LOCK_FOR} where id = ${input.targetId}`,
        );
        // 3. the saga row, the event that starts it, and the audit.
        const inserted = (await tx.execute(
          sql`insert into identity.account_deletions (user_id, requested_by, reason, requested_at)
              values (${input.targetId}, ${input.requestedBy}, ${input.reason}, ${at}::timestamptz)
              returning ${COLUMNS}`,
        )) as unknown as DeletionRow[];
        await emitAccountDeleted(tx, input.targetId);
        if (input.auditedActorId !== null)
          await audit(tx, input.auditedActorId, input.targetId, input.reason);

        const row = inserted[0];
        if (row === undefined) return err(toAppError('requestAccountDeletion', new Error('no row inserted')));
        return ok(toDeletion(row));
      });
    } catch (error) {
      return err(toStoreError('requestAccountDeletion', error));
    }
  },

  async find(userId) {
    try {
      const rows = (await db.execute(
        sql`select ${COLUMNS} from identity.account_deletions where user_id = ${userId}`,
      )) as unknown as DeletionRow[];
      const row = rows[0];
      return ok(row === undefined ? null : toDeletion(row));
    } catch (error) {
      return err(toAppError('findAccountDeletion', error));
    }
  },

  async recordStep(userId, step, outcome, reason) {
    try {
      return await db.transaction(async (tx) => {
        const current = await selectForUpdate(tx, userId);
        if (current === null) return ok(null);
        const next = applyStepReport(current, step, outcome, reason);
        if (next !== current) await writeProgress(tx, next);
        return ok(next);
      });
    } catch (error) {
      return err(toAppError('recordAccountDeletionStep', error));
    }
  },

  async complete(userId, now) {
    try {
      return await db.transaction(async (tx) => {
        const current = await selectForUpdate(tx, userId);
        if (current === null) return ok(null);
        if (current.status === 'completed') return ok(current);
        // Last of all: the sign-in itself. Supabase Auth's own FKs clear its sessions, identities and tokens.
        await tx.execute(sql`delete from auth.users where id = ${userId}`);
        const rows = (await tx.execute(
          sql`update identity.account_deletions
                 set status = 'completed', completed_at = ${now.toISOString()}::timestamptz, blocked_reason = null
               where user_id = ${userId}
               returning ${COLUMNS}`,
        )) as unknown as DeletionRow[];
        const row = rows[0];
        return ok(row === undefined ? null : toDeletion(row));
      });
    } catch (error) {
      return err(toStoreError('completeAccountDeletion', error));
    }
  },
});

const audit = async (tx: Tx, actorId: string, targetId: string, reason: string | null): Promise<void> => {
  await tx.execute(
    sql`insert into identity.admin_audit (id, actor_id, action, target_id, reason)
        values (${uuidv7()}, ${actorId}, 'delete', ${targetId}, ${reason})`,
  );
};
