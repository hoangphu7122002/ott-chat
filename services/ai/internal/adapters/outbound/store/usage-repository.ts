import { and, eq, isNull, lte, sql } from 'drizzle-orm';
import { appError, err, ErrorCode, invalid, ok, type AppError, type Clock, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import { DEFAULT_BUDGET_LIMITS } from '@ai/domain/index.js';
import type { ReservedLedger, UsageReservation, UsageStore } from '@ai/application/ports.js';
import { usageLedger } from './schema.js';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

type DailyRow = {
  readonly scope: string;
  readonly total_cost_micro_usd: string | number;
};

function nextUtcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0));
}

function nextUtcMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
}

function secondsUntil(now: Date, target: Date): number {
  return Math.max(1, Math.ceil((target.getTime() - now.getTime()) / 1000));
}

export const createUsageRepository = (db: Database, clock?: Clock): UsageStore => {
  const getNow = () => clock?.now() ?? new Date();

  return {
    async reserveUsage(reservation: UsageReservation): Promise<Result<ReservedLedger, AppError>> {
      let outcome: Result<ReservedLedger, AppError> | undefined;
      try {
        await db.transaction(async (tx: Tx) => {
          const now = getNow();
          const nowIso = now.toISOString();

          // 1. Reap any expired uncommitted reservations
          await reapExpired(tx, now);

          // 2. Check idempotency
          const [existing] = await tx
            .select()
            .from(usageLedger)
            .where(
              and(
                eq(usageLedger.callerService, reservation.callerService),
                eq(usageLedger.idempotencyKey, reservation.idempotencyKey),
                isNull(usageLedger.deletedAt),
              ),
            )
            .limit(1);

          if (existing) {
            if (
              existing.callerUserId !== reservation.callerUserId ||
              existing.feature !== reservation.feature
            ) {
              outcome = err(invalid('Idempotency key already used for a different user or feature'));
              tx.rollback();
              return;
            }
            const reservedCost = Number(existing.reservedCostMicroUsd);
            const expiresAt = new Date(existing.expiresAt).getTime();
            if (existing.status === 'reserved' && expiresAt > now.getTime()) {
              outcome = ok({
                id: existing.id,
                status: 'reserved',
                reservedCostMicroUsd: reservedCost,
              });
              return;
            }
            // If existing status is 'settled', we still verify budget caps below before returning;
            // if 'cancelled' or 'reaped', its quota was already refunded and we re-reserve under existing.id.
          }

          // 3. Check caps and budgets with row locks to avoid race conditions
          const dayStr = nowIso.slice(0, 10);
          const monthStr = `${dayStr.slice(0, 7)}-01`;
          const userScope = `user:${reservation.callerUserId}`;

          // Ensure zero rows exist so SELECT ... FOR UPDATE acquires row locks
          await tx.execute(sql`
            INSERT INTO ai.usage_daily (scope, day, total_cost_micro_usd, total_requests, created_at, updated_at)
            VALUES 
              (${userScope}, ${dayStr}::date, 0, 0, ${nowIso}::timestamptz, ${nowIso}::timestamptz),
              ('global', ${dayStr}::date, 0, 0, ${nowIso}::timestamptz, ${nowIso}::timestamptz),
              ('global_month', ${monthStr}::date, 0, 0, ${nowIso}::timestamptz, ${nowIso}::timestamptz)
            ON CONFLICT (scope, day) DO NOTHING
          `);

          // Lock the 3 rows (filtering deleted_at IS NULL per Hard Rule 7)
          const lockedRows = await tx.execute<DailyRow>(sql`
            SELECT scope, total_cost_micro_usd
            FROM ai.usage_daily
            WHERE ((scope = ${userScope} AND day = ${dayStr}::date)
               OR (scope = 'global' AND day = ${dayStr}::date)
               OR (scope = 'global_month' AND day = ${monthStr}::date))
              AND deleted_at IS NULL
            FOR UPDATE
          `);

          let userDayCost = 0;
          let globalDayCost = 0;
          let globalMonthCost = 0;

          for (const row of lockedRows) {
            const cost = Number(row.total_cost_micro_usd);
            if (row.scope === userScope) userDayCost = cost;
            if (row.scope === 'global') globalDayCost = cost;
            if (row.scope === 'global_month') globalMonthCost = cost;
          }

          const toAdd = reservation.reservedCostMicroUsd;
          if (userDayCost + toAdd > DEFAULT_BUDGET_LIMITS.userDailyCapMicroUsd) {
            const resetDate = nextUtcMidnight(now);
            outcome = err(
              appError(ErrorCode.RateLimited, 'User daily AI quota exceeded', {
                retryAfterSec: secondsUntil(now, resetDate),
                resetAt: resetDate.toISOString(),
                scope: 'user_daily',
              }),
            );
            tx.rollback();
            return;
          }
          if (globalDayCost + toAdd > DEFAULT_BUDGET_LIMITS.globalDailyBudgetMicroUsd) {
            const resetDate = nextUtcMidnight(now);
            outcome = err(
              appError(ErrorCode.RateLimited, 'Global daily AI budget exceeded', {
                retryAfterSec: secondsUntil(now, resetDate),
                resetAt: resetDate.toISOString(),
                scope: 'global_daily',
              }),
            );
            tx.rollback();
            return;
          }
          if (globalMonthCost + toAdd > DEFAULT_BUDGET_LIMITS.globalMonthlyBudgetMicroUsd) {
            const resetDate = nextUtcMonthStart(now);
            outcome = err(
              appError(ErrorCode.RateLimited, 'Global monthly AI budget exceeded', {
                retryAfterSec: secondsUntil(now, resetDate),
                resetAt: resetDate.toISOString(),
                scope: 'global_monthly',
              }),
            );
            tx.rollback();
            return;
          }

          if (existing?.status === 'settled') {
            outcome = ok({
              id: existing.id,
              status: 'settled',
              reservedCostMicroUsd: Number(existing.reservedCostMicroUsd),
              wasAlreadySettled: true,
            });
            return;
          }

          // 4. Insert new reservation or re-activate cancelled/reaped reservation
          const ledgerId = existing ? existing.id : reservation.id;
          if (existing) {
            await tx
              .update(usageLedger)
              .set({
                status: 'reserved',
                reservedCostMicroUsd: reservation.reservedCostMicroUsd,
                settledCostMicroUsd: 0,
                expiresAt: reservation.expiresAt.toISOString(),
                createdAt: nowIso,
                updatedAt: nowIso,
              })
              .where(eq(usageLedger.id, existing.id));
          } else {
            await tx.insert(usageLedger).values({
              id: reservation.id,
              callerService: reservation.callerService,
              callerUserId: reservation.callerUserId,
              feature: reservation.feature,
              provider: reservation.provider,
              model: reservation.model,
              status: 'reserved',
              reservedCostMicroUsd: reservation.reservedCostMicroUsd,
              settledCostMicroUsd: 0,
              idempotencyKey: reservation.idempotencyKey,
              expiresAt: reservation.expiresAt.toISOString(),
              createdAt: nowIso,
              updatedAt: nowIso,
            });
          }

          // 5. Increment daily rollups (filtering deleted_at IS NULL per Hard Rule 7)
          await tx.execute(sql`
            UPDATE ai.usage_daily
            SET total_cost_micro_usd = total_cost_micro_usd + ${toAdd},
                total_requests = total_requests + 1,
                updated_at = ${nowIso}::timestamptz
            WHERE ((scope = ${userScope} AND day = ${dayStr}::date)
               OR (scope = 'global' AND day = ${dayStr}::date)
               OR (scope = 'global_month' AND day = ${monthStr}::date))
              AND deleted_at IS NULL
          `);

          outcome = ok({
            id: ledgerId,
            status: 'reserved',
            reservedCostMicroUsd: reservation.reservedCostMicroUsd,
          });
        });
        return outcome ?? err(toAppError('reserveUsage', new Error('transaction produced no outcome')));
      } catch (error) {
        if (outcome !== undefined && !outcome.ok) return outcome;
        return err(toAppError('reserveUsage', error));
      }
    },

    async settleUsage(
      id: string,
      actualCostMicroUsd: number,
      inputTokens?: number,
      outputTokens?: number,
      latencyMs?: number,
    ): Promise<Result<void, AppError>> {
      try {
        return await db.transaction(async (tx: Tx) => {
          const now = getNow();
          const nowIso = now.toISOString();

          const [updated] = await tx
            .update(usageLedger)
            .set({
              status: 'settled',
              settledCostMicroUsd: actualCostMicroUsd,
              inputTokens: inputTokens ?? null,
              outputTokens: outputTokens ?? null,
              latencyMs: latencyMs ?? null,
              updatedAt: nowIso,
            })
            .where(
              and(eq(usageLedger.id, id), eq(usageLedger.status, 'reserved'), isNull(usageLedger.deletedAt)),
            )
            .returning();

          if (updated) {
            const reservedCost = Number(updated.reservedCostMicroUsd);
            const diff = actualCostMicroUsd - reservedCost;
            if (diff !== 0) {
              await adjustDailyUsage(tx, updated.callerUserId, new Date(updated.createdAt), diff, 0, nowIso);
            }
          }

          return ok(undefined);
        });
      } catch (error) {
        return err(toAppError('settleUsage', error));
      }
    },

    async cancelUsage(id: string, reason?: string): Promise<Result<void, AppError>> {
      void reason;
      try {
        return await db.transaction(async (tx: Tx) => {
          const now = getNow();
          const nowIso = now.toISOString();

          const [updated] = await tx
            .update(usageLedger)
            .set({
              status: 'cancelled',
              updatedAt: nowIso,
            })
            .where(
              and(eq(usageLedger.id, id), eq(usageLedger.status, 'reserved'), isNull(usageLedger.deletedAt)),
            )
            .returning();

          if (updated) {
            const reservedCost = Number(updated.reservedCostMicroUsd);
            await adjustDailyUsage(
              tx,
              updated.callerUserId,
              new Date(updated.createdAt),
              -reservedCost,
              -1,
              nowIso,
            );
          }

          return ok(undefined);
        });
      } catch (error) {
        return err(toAppError('cancelUsage', error));
      }
    },
  };
};

async function adjustDailyUsage(
  executor: Tx,
  userId: string,
  date: Date,
  costDelta: number,
  requestDelta: number,
  nowIso: string,
): Promise<void> {
  const dayStr = date.toISOString().slice(0, 10);
  const monthStr = `${dayStr.slice(0, 7)}-01`;
  const userScope = `user:${userId}`;

  // Adjust user day
  await executor.execute(sql`
    INSERT INTO ai.usage_daily (scope, day, total_cost_micro_usd, total_requests, created_at, updated_at)
    VALUES (${userScope}, ${dayStr}::date, ${costDelta}, ${requestDelta}, ${nowIso}::timestamptz, ${nowIso}::timestamptz)
    ON CONFLICT (scope, day) DO UPDATE
    SET total_cost_micro_usd = ai.usage_daily.total_cost_micro_usd + ${costDelta},
        total_requests = ai.usage_daily.total_requests + ${requestDelta},
        updated_at = ${nowIso}::timestamptz
  `);

  // Adjust global day
  await executor.execute(sql`
    INSERT INTO ai.usage_daily (scope, day, total_cost_micro_usd, total_requests, created_at, updated_at)
    VALUES ('global', ${dayStr}::date, ${costDelta}, ${requestDelta}, ${nowIso}::timestamptz, ${nowIso}::timestamptz)
    ON CONFLICT (scope, day) DO UPDATE
    SET total_cost_micro_usd = ai.usage_daily.total_cost_micro_usd + ${costDelta},
        total_requests = ai.usage_daily.total_requests + ${requestDelta},
        updated_at = ${nowIso}::timestamptz
  `);

  // Adjust global month
  await executor.execute(sql`
    INSERT INTO ai.usage_daily (scope, day, total_cost_micro_usd, total_requests, created_at, updated_at)
    VALUES ('global_month', ${monthStr}::date, ${costDelta}, ${requestDelta}, ${nowIso}::timestamptz, ${nowIso}::timestamptz)
    ON CONFLICT (scope, day) DO UPDATE
    SET total_cost_micro_usd = ai.usage_daily.total_cost_micro_usd + ${costDelta},
        total_requests = ai.usage_daily.total_requests + ${requestDelta},
        updated_at = ${nowIso}::timestamptz
  `);
}

async function reapExpired(executor: Tx, now: Date): Promise<void> {
  const nowIso = now.toISOString();
  const expired = await executor
    .update(usageLedger)
    .set({
      status: 'reaped',
      updatedAt: nowIso,
    })
    .where(
      and(
        eq(usageLedger.status, 'reserved'),
        lte(usageLedger.expiresAt, nowIso),
        isNull(usageLedger.deletedAt),
      ),
    )
    .returning();

  for (const row of expired) {
    const reservedCost = Number(row.reservedCostMicroUsd);
    await adjustDailyUsage(executor, row.callerUserId, new Date(row.createdAt), -reservedCost, -1, nowIso);
  }
}
