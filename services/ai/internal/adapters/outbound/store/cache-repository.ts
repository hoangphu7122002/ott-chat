import { and, eq, gt, isNull } from 'drizzle-orm';
import { err, ok, type AppError, type Clock, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { AiFeature, AiProvider } from '@ai/contract/api/ai.js';
import type { ResultCacheStore } from '@ai/application/ports.js';
import { resultCache } from './schema.js';

export const createResultCacheRepository = (db: Database, clock?: Clock): ResultCacheStore => ({
  async get(key: string): Promise<Result<string | undefined, AppError>> {
    try {
      const nowIso = (clock?.now() ?? new Date()).toISOString();
      const [row] = await db
        .select({ resultJson: resultCache.resultJson })
        .from(resultCache)
        .where(
          and(
            eq(resultCache.cacheKey, key),
            gt(resultCache.expiresAt, nowIso),
            isNull(resultCache.deletedAt),
          ),
        )
        .limit(1);

      return ok(row?.resultJson);
    } catch (error) {
      return err(toAppError('get', error));
    }
  },

  async set(
    key: string,
    feature: AiFeature,
    provider: AiProvider,
    model: string,
    resultJson: string,
    ttlSeconds: number,
  ): Promise<Result<void, AppError>> {
    try {
      const now = clock?.now() ?? new Date();
      const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();

      await db
        .insert(resultCache)
        .values({
          cacheKey: key,
          feature,
          provider,
          model,
          resultJson,
          expiresAt,
          createdAt: now.toISOString(),
          deletedAt: null,
        })
        .onConflictDoUpdate({
          target: resultCache.cacheKey,
          set: {
            resultJson,
            expiresAt,
            deletedAt: null,
          },
        });

      return ok(undefined);
    } catch (error) {
      return err(toAppError('set', error));
    }
  },
});
