import { and, eq, isNull } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { AiFeature, AiProvider } from '@ai/contract/api/ai.js';
import { isAiFeature, isAiProvider, type ConsentRecord } from '@ai/domain/index.js';
import type { ConsentStore } from '@ai/application/ports.js';
import { consent } from './schema.js';

export const createConsentRepository = (db: Database): ConsentStore => ({
  async findConsent(
    userId: string,
    feature: AiFeature,
    provider: AiProvider,
  ): Promise<Result<ConsentRecord | undefined, AppError>> {
    try {
      const [row] = await db
        .select()
        .from(consent)
        .where(
          and(
            eq(consent.userId, userId),
            eq(consent.feature, feature),
            eq(consent.provider, provider),
            isNull(consent.deletedAt),
          ),
        )
        .limit(1);

      if (!row || !isAiFeature(row.feature) || !isAiProvider(row.provider)) {
        return ok(undefined);
      }

      return ok({
        userId: row.userId,
        feature: row.feature,
        provider: row.provider,
        noticeVersion: row.noticeVersion,
        consentedAt: new Date(row.consentedAt),
        revokedAt: row.revokedAt ? new Date(row.revokedAt) : undefined,
      });
    } catch (error) {
      return err(toAppError('findConsent', error));
    }
  },

  async recordConsent(record: ConsentRecord): Promise<Result<void, AppError>> {
    try {
      const revokedStr = record.revokedAt ? record.revokedAt.toISOString() : null;

      await db
        .insert(consent)
        .values({
          userId: record.userId,
          feature: record.feature,
          provider: record.provider,
          noticeVersion: record.noticeVersion,
          consentedAt: record.consentedAt.toISOString(),
          revokedAt: revokedStr,
          deletedAt: null,
        })
        .onConflictDoUpdate({
          target: [consent.userId, consent.feature, consent.provider],
          set: {
            noticeVersion: record.noticeVersion,
            consentedAt: record.consentedAt.toISOString(),
            revokedAt: revokedStr,
            deletedAt: null,
          },
        });

      return ok(undefined);
    } catch (error) {
      return err(toAppError('recordConsent', error));
    }
  },
});
