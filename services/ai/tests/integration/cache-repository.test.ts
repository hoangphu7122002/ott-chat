import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { fixedClock } from '@ott/kernel';
import { createResultCacheRepository } from '@ai/adapters/outbound/store/cache-repository.js';
import { db } from './support.js';

describe('Result Cache Repository Integration', () => {
  const fixedNow = new Date('2026-11-05T12:00:00.000Z');
  const clock = fixedClock(fixedNow);
  const repo = createResultCacheRepository(db, clock);

  it('returns undefined for cache miss', async () => {
    const key = `miss-${randomUUID()}`;
    const result = await repo.get(key);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toBeUndefined();
  });

  it('sets and retrieves cache entry', async () => {
    const key = `hit-${randomUUID()}`;
    const json = JSON.stringify({ summary: 'hello world' });

    const setResult = await repo.set(key, 'summarize', 'openai', 'gpt-4o-mini', json, 300);
    expect(setResult.ok).toBe(true);

    const getResult = await repo.get(key);
    expect(getResult.ok).toBe(true);
    if (!getResult.ok) return;
    expect(getResult.value).toBe(json);
  });

  it('filters out expired cache entries', async () => {
    const key = `expired-${randomUUID()}`;
    const json = JSON.stringify({ summary: 'expired soon' });

    // Insert with negative TTL so it expires in the past
    await repo.set(key, 'summarize', 'openai', 'gpt-4o-mini', json, -10);

    const getResult = await repo.get(key);
    expect(getResult.ok).toBe(true);
    if (!getResult.ok) return;
    expect(getResult.value).toBeUndefined();
  });

  it('filters out soft-deleted cache entries', async () => {
    const key = `deleted-${randomUUID()}`;
    const json = JSON.stringify({ summary: 'will be deleted' });

    await repo.set(key, 'summarize', 'openai', 'gpt-4o-mini', json, 300);

    await db.execute(sql`
      UPDATE ai.result_cache
      SET deleted_at = ${fixedNow.toISOString()}::timestamptz
      WHERE cache_key = ${key}
    `);

    const getResult = await repo.get(key);
    expect(getResult.ok).toBe(true);
    if (!getResult.ok) return;
    expect(getResult.value).toBeUndefined();
  });
});
