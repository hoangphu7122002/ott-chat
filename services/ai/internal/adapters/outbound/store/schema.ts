import { sql } from 'drizzle-orm';
import {
  bigint,
  date,
  index,
  integer,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

/**
 * AI service schema tables as Drizzle sees them. Hand-written on purpose
 * (D-129, ENV-1). Every column has an explicit SQL name.
 * No foreign keys and no CHECK constraints (D-104, D-105).
 */
export const ai = pgSchema('ai');

export const usageLedger = ai.table(
  'usage_ledger',
  {
    id: text('id').primaryKey().notNull(), // uuidv7
    callerService: text('caller_service').notNull(),
    callerUserId: text('caller_user_id').notNull(), // identity.profiles.id soft ref (D-104)
    feature: text('feature').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    status: text('status').notNull(), // 'reserved' | 'settled' | 'cancelled' | 'reaped'
    reservedCostMicroUsd: bigint('reserved_cost_micro_usd', { mode: 'number' }).notNull(),
    settledCostMicroUsd: bigint('settled_cost_micro_usd', { mode: 'number' }).default(0).notNull(),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    latencyMs: integer('latency_ms'),
    idempotencyKey: text('idempotency_key').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    uniqueIndex('usage_ledger_caller_idempotency_idx')
      .using('btree', table.callerService, table.idempotencyKey)
      .where(sql`deleted_at IS NULL`),
    index('usage_ledger_status_expires_idx')
      .using('btree', table.status, table.expiresAt)
      .where(sql`deleted_at IS NULL`),
    index('usage_ledger_user_created_idx')
      .using('btree', table.callerUserId, table.createdAt)
      .where(sql`deleted_at IS NULL`),
  ],
);

export const usageDaily = ai.table(
  'usage_daily',
  {
    scope: text('scope').notNull(), // user:<uuid>, global, global_month
    day: date('day').notNull(),
    totalCostMicroUsd: bigint('total_cost_micro_usd', { mode: 'number' }).default(0).notNull(),
    totalRequests: integer('total_requests').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [primaryKey({ columns: [table.scope, table.day] })],
);

export const consent = ai.table(
  'consent',
  {
    userId: text('user_id').notNull(), // identity.profiles.id soft ref (D-104)
    feature: text('feature').notNull(),
    provider: text('provider').notNull(),
    noticeVersion: text('notice_version').notNull(),
    consentedAt: timestamp('consented_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'string' }),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.feature, table.provider] })],
);

export const resultCache = ai.table(
  'result_cache',
  {
    cacheKey: text('cache_key').primaryKey().notNull(),
    feature: text('feature').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    resultJson: text('result_json').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    index('result_cache_expires_idx')
      .using('btree', table.expiresAt)
      .where(sql`deleted_at IS NULL`),
  ],
);
