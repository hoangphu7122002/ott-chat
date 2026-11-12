import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { fixedClock } from '@ott/kernel';
import { DEFAULT_BUDGET_LIMITS } from '@ai/domain/index.js';
import { createUsageRepository } from '@ai/adapters/outbound/store/usage-repository.js';
import { db } from './support.js';

describe('Usage Repository Integration', () => {
  const fixedNow = new Date('2026-11-05T12:00:00.000Z');
  const fixedDay = '2026-11-05';
  const fixedMonth = '2026-11-01';
  const clock = fixedClock(fixedNow);
  const repo = createUsageRepository(db, clock);

  it('reserves usage and records daily rollup', async () => {
    const userId = randomUUID();
    const reservationId = randomUUID();
    const idempotencyKey = randomUUID();
    const expiresAt = new Date(fixedNow.getTime() + 60_000);

    const result = await repo.reserveUsage({
      id: reservationId,
      callerService: 'moderation',
      callerUserId: userId,
      feature: 'moderation',
      provider: 'openai',
      model: 'omni-moderation-latest',
      reservedCostMicroUsd: 500,
      idempotencyKey,
      expiresAt,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.id).toBe(reservationId);
    expect(result.value.status).toBe('reserved');
    expect(result.value.reservedCostMicroUsd).toBe(500);

    // Verify daily rollup for user
    const rows = await db.execute<{ total_cost_micro_usd: string; total_requests: number }>(sql`
      SELECT total_cost_micro_usd, total_requests
      FROM ai.usage_daily
      WHERE scope = ${`user:${userId}`} AND day = ${fixedDay}::date
    `);
    expect(rows.length).toBe(1);
    expect(Number(rows[0]!.total_cost_micro_usd)).toBe(500);
    expect(rows[0]!.total_requests).toBe(1);
  });

  it('is idempotent on callerService and idempotencyKey', async () => {
    const userId = randomUUID();
    const reservationId = randomUUID();
    const idempotencyKey = randomUUID();
    const expiresAt = new Date(fixedNow.getTime() + 60_000);

    const first = await repo.reserveUsage({
      id: reservationId,
      callerService: 'chat',
      callerUserId: userId,
      feature: 'smart_reply',
      provider: 'openai',
      model: 'gpt-4o-mini',
      reservedCostMicroUsd: 1000,
      idempotencyKey,
      expiresAt,
    });
    expect(first.ok).toBe(true);

    const second = await repo.reserveUsage({
      id: randomUUID(), // different id
      callerService: 'chat',
      callerUserId: userId,
      feature: 'smart_reply',
      provider: 'openai',
      model: 'gpt-4o-mini',
      reservedCostMicroUsd: 1000,
      idempotencyKey,
      expiresAt,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    // Must return the original reservation id
    expect(second.value.id).toBe(reservationId);
    expect(second.value.status).toBe('reserved');
  });

  it('settles usage and adjusts daily rollup by cost delta', async () => {
    const userId = randomUUID();
    const reservationId = randomUUID();
    const idempotencyKey = randomUUID();
    const expiresAt = new Date(fixedNow.getTime() + 60_000);

    await repo.reserveUsage({
      id: reservationId,
      callerService: 'chat',
      callerUserId: userId,
      feature: 'smart_reply',
      provider: 'openai',
      model: 'gpt-4o-mini',
      reservedCostMicroUsd: 1000,
      idempotencyKey,
      expiresAt,
    });

    // Settle with actual cost 600 (difference = -400)
    const settleResult = await repo.settleUsage(reservationId, 600, 10, 20, 150);
    expect(settleResult.ok).toBe(true);

    // Verify ledger row
    const ledgerRows = await db.execute<{
      status: string;
      settled_cost_micro_usd: string;
      input_tokens: number;
      output_tokens: number;
    }>(sql`
      SELECT status, settled_cost_micro_usd, input_tokens, output_tokens
      FROM ai.usage_ledger
      WHERE id = ${reservationId}
    `);
    expect(ledgerRows[0]!.status).toBe('settled');
    expect(Number(ledgerRows[0]!.settled_cost_micro_usd)).toBe(600);
    expect(ledgerRows[0]!.input_tokens).toBe(10);
    expect(ledgerRows[0]!.output_tokens).toBe(20);

    // Verify daily rollup was adjusted to 600
    const dailyRows = await db.execute<{ total_cost_micro_usd: string }>(sql`
      SELECT total_cost_micro_usd
      FROM ai.usage_daily
      WHERE scope = ${`user:${userId}`} AND day = ${fixedDay}::date
    `);
    expect(Number(dailyRows[0]!.total_cost_micro_usd)).toBe(600);
  });

  it('cancels usage and restores reserved quota', async () => {
    const userId = randomUUID();
    const reservationId = randomUUID();
    const idempotencyKey = randomUUID();
    const expiresAt = new Date(fixedNow.getTime() + 60_000);

    await repo.reserveUsage({
      id: reservationId,
      callerService: 'chat',
      callerUserId: userId,
      feature: 'summarize',
      provider: 'openai',
      model: 'gpt-4o-mini',
      reservedCostMicroUsd: 2000,
      idempotencyKey,
      expiresAt,
    });

    const cancelResult = await repo.cancelUsage(reservationId, 'upstream error');
    expect(cancelResult.ok).toBe(true);

    // Verify daily rollup restored to 0
    const dailyRows = await db.execute<{ total_cost_micro_usd: string; total_requests: number }>(sql`
      SELECT total_cost_micro_usd, total_requests
      FROM ai.usage_daily
      WHERE scope = ${`user:${userId}`} AND day = ${fixedDay}::date
    `);
    expect(Number(dailyRows[0]!.total_cost_micro_usd)).toBe(0);
    expect(dailyRows[0]!.total_requests).toBe(0);
  });

  it('re-reserves and settles cleanly when retrying a cancelled idempotencyKey', async () => {
    const userId = randomUUID();
    const reservationId = randomUUID();
    const idempotencyKey = randomUUID();
    const expiresAt = new Date(fixedNow.getTime() + 60_000);

    // 1. Reserve and then cancel (simulating transient upstream failure)
    await repo.reserveUsage({
      id: reservationId,
      callerService: 'chat',
      callerUserId: userId,
      feature: 'smart_reply',
      provider: 'openai',
      model: 'gpt-4o-mini',
      reservedCostMicroUsd: 1000,
      idempotencyKey,
      expiresAt,
    });
    await repo.cancelUsage(reservationId, 'transient 503');

    // 2. Retry with same (callerService, idempotencyKey)
    const retried = await repo.reserveUsage({
      id: randomUUID(),
      callerService: 'chat',
      callerUserId: userId,
      feature: 'smart_reply',
      provider: 'openai',
      model: 'gpt-4o-mini',
      reservedCostMicroUsd: 1000,
      idempotencyKey,
      expiresAt,
    });
    expect(retried.ok).toBe(true);
    if (!retried.ok) return;
    expect(retried.value.id).toBe(reservationId);
    expect(retried.value.status).toBe('reserved');

    // 3. Settle the retried reservation
    const settled = await repo.settleUsage(retried.value.id, 750, 10, 15, 120);
    expect(settled.ok).toBe(true);

    const dailyRows = await db.execute<{ total_cost_micro_usd: string; total_requests: number }>(sql`
      SELECT total_cost_micro_usd, total_requests
      FROM ai.usage_daily
      WHERE scope = ${`user:${userId}`} AND day = ${fixedDay}::date
    `);
    expect(Number(dailyRows[0]!.total_cost_micro_usd)).toBe(750);
    expect(dailyRows[0]!.total_requests).toBe(1);
  });

  it('rejects reservation when user daily cap is exceeded', async () => {
    const userId = randomUUID();
    const reservationId = randomUUID();
    const idempotencyKey = randomUUID();
    const expiresAt = new Date(fixedNow.getTime() + 60_000);

    // Try to reserve more than the entire user daily cap
    const result = await repo.reserveUsage({
      id: reservationId,
      callerService: 'chat',
      callerUserId: userId,
      feature: 'transcription',
      provider: 'openai',
      model: 'whisper-1',
      reservedCostMicroUsd: DEFAULT_BUDGET_LIMITS.userDailyCapMicroUsd + 1,
      idempotencyKey,
      expiresAt,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('RATE_LIMITED');
    expect(result.error.detail).toEqual({
      retryAfterSec: 43_200,
      resetAt: '2026-11-06T00:00:00.000Z',
      scope: 'user_daily',
    });
  });

  it('rejects reservation with global_daily and global_monthly scopes and resetAt', async () => {
    const isolatedNow = new Date('2031-03-15T12:00:00.000Z');
    const isolatedDay = '2031-03-15';
    const isolatedMonth = '2031-03-01';
    const isolatedRepo = createUsageRepository(db, fixedClock(isolatedNow));
    const userId = randomUUID();

    try {
      await db.execute(sql`
        INSERT INTO ai.usage_daily (scope, day, total_cost_micro_usd, total_requests, created_at, updated_at)
        VALUES
          ('global', ${isolatedDay}::date, ${DEFAULT_BUDGET_LIMITS.globalDailyBudgetMicroUsd}, 1, ${isolatedNow.toISOString()}::timestamptz, ${isolatedNow.toISOString()}::timestamptz),
          ('global_month', ${isolatedMonth}::date, 0, 0, ${isolatedNow.toISOString()}::timestamptz, ${isolatedNow.toISOString()}::timestamptz)
        ON CONFLICT (scope, day) DO UPDATE
        SET total_cost_micro_usd = EXCLUDED.total_cost_micro_usd,
            deleted_at = NULL
      `);

      const dailyRes = await isolatedRepo.reserveUsage({
        id: randomUUID(),
        callerService: 'chat',
        callerUserId: userId,
        feature: 'translate',
        provider: 'openai',
        model: 'gpt-4o-mini',
        reservedCostMicroUsd: 100,
        idempotencyKey: randomUUID(),
        expiresAt: new Date(isolatedNow.getTime() + 60_000),
      });

      expect(dailyRes.ok).toBe(false);
      if (!dailyRes.ok) {
        expect(dailyRes.error.code).toBe('RATE_LIMITED');
        expect(dailyRes.error.detail).toEqual({
          retryAfterSec: 43_200,
          resetAt: '2031-03-16T00:00:00.000Z',
          scope: 'global_daily',
        });
      }

      await db.execute(sql`
        UPDATE ai.usage_daily
        SET total_cost_micro_usd = CASE
          WHEN scope = 'global' THEN 0
          WHEN scope = 'global_month' THEN ${DEFAULT_BUDGET_LIMITS.globalMonthlyBudgetMicroUsd}
          ELSE total_cost_micro_usd
        END
        WHERE (scope = 'global' AND day = ${isolatedDay}::date)
           OR (scope = 'global_month' AND day = ${isolatedMonth}::date)
      `);

      const monthlyRes = await isolatedRepo.reserveUsage({
        id: randomUUID(),
        callerService: 'chat',
        callerUserId: userId,
        feature: 'summarize',
        provider: 'openai',
        model: 'gpt-4o-mini',
        reservedCostMicroUsd: 100,
        idempotencyKey: randomUUID(),
        expiresAt: new Date(isolatedNow.getTime() + 60_000),
      });

      expect(monthlyRes.ok).toBe(false);
      if (!monthlyRes.ok) {
        expect(monthlyRes.error.code).toBe('RATE_LIMITED');
        expect(monthlyRes.error.detail).toEqual({
          retryAfterSec: 1_425_600,
          resetAt: '2031-04-01T00:00:00.000Z',
          scope: 'global_monthly',
        });
      }
    } finally {
      await db.execute(sql`
        DELETE FROM ai.usage_daily
        WHERE (scope = 'global' AND day = ${isolatedDay}::date)
           OR (scope = 'global_month' AND day = ${isolatedMonth}::date)
           OR (scope = ${`user:${userId}`} AND day = ${isolatedDay}::date)
      `);
    }
  });

  it('reaps expired reservations on subsequent reserveUsage', async () => {
    const userId = randomUUID();
    const expiredReservationId = randomUUID();
    const past = new Date(fixedNow.getTime() - 60_000);
    const pastIso = past.toISOString();

    // Insert an already expired reservation directly
    await db.execute(sql`
      INSERT INTO ai.usage_ledger (
        id, caller_service, caller_user_id, feature, provider, model, status,
        reserved_cost_micro_usd, settled_cost_micro_usd, idempotency_key, expires_at, created_at, updated_at
      ) VALUES (
        ${expiredReservationId}, 'chat', ${userId}, 'smart_reply', 'openai', 'gpt-4o-mini', 'reserved',
        1500, 0, ${randomUUID()}, ${pastIso}::timestamptz, ${pastIso}::timestamptz, ${pastIso}::timestamptz
      )
    `);

    // Increment daily usage across all 3 scopes to match a real reservation
    await db.execute(sql`
      INSERT INTO ai.usage_daily (scope, day, total_cost_micro_usd, total_requests, created_at, updated_at)
      VALUES
        (${`user:${userId}`}, ${fixedDay}::date, 1500, 1, ${pastIso}::timestamptz, ${pastIso}::timestamptz),
        ('global', ${fixedDay}::date, 1500, 1, ${pastIso}::timestamptz, ${pastIso}::timestamptz),
        ('global_month', ${fixedMonth}::date, 1500, 1, ${pastIso}::timestamptz, ${pastIso}::timestamptz)
      ON CONFLICT (scope, day) DO UPDATE
      SET total_cost_micro_usd = ai.usage_daily.total_cost_micro_usd + 1500,
          total_requests = ai.usage_daily.total_requests + 1
    `);

    // Now trigger reserveUsage with a new reservation
    const newReservationId = randomUUID();
    const result = await repo.reserveUsage({
      id: newReservationId,
      callerService: 'chat',
      callerUserId: userId,
      feature: 'smart_reply',
      provider: 'openai',
      model: 'gpt-4o-mini',
      reservedCostMicroUsd: 500,
      idempotencyKey: randomUUID(),
      expiresAt: new Date(fixedNow.getTime() + 60_000),
    });

    expect(result.ok).toBe(true);

    // Verify the expired reservation was reaped
    const expiredRow = await db.execute<{ status: string }>(sql`
      SELECT status FROM ai.usage_ledger WHERE id = ${expiredReservationId}
    `);
    expect(expiredRow[0]!.status).toBe('reaped');

    // Daily rollup should be: (1500 initial - 1500 reaped + 500 new) = 500
    const dailyRows = await db.execute<{ total_cost_micro_usd: string; total_requests: number }>(sql`
      SELECT total_cost_micro_usd, total_requests
      FROM ai.usage_daily
      WHERE scope = ${`user:${userId}`} AND day = ${fixedDay}::date
    `);
    expect(Number(dailyRows[0]!.total_cost_micro_usd)).toBe(500);
    expect(dailyRows[0]!.total_requests).toBe(1);
  });
});
