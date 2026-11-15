import { createHash } from 'node:crypto';
import { ok, type AppError, type Result } from '@ott/kernel';
import type { AiProvider, ModerateRequest, ModerateResponse } from '@ai/contract/api/ai.js';
import { defaultModelForFeature } from '@ai/domain/index.js';
import { checkAndReserve, checkFeatureAndConsent, type CheckAndReserveDeps } from './check-and-reserve.js';
import type { ModerationProviderPort, ResultCacheStore } from './ports.js';

export interface ExecuteModerationDeps extends CheckAndReserveDeps {
  readonly moderationProvider: ModerationProviderPort;
  readonly resultCache: ResultCacheStore;
  readonly newId: () => string;
  readonly provider?: AiProvider | undefined;
}

const CACHE_TTL_SECONDS = 86_400; // 24 hours

function hashPrompt(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export async function executeModeration(
  deps: ExecuteModerationDeps,
  request: ModerateRequest,
  callerService = 'moderation',
): Promise<Result<ModerateResponse, AppError>> {
  const provider = deps.provider ?? 'openai';
  const model = defaultModelForFeature('moderation', provider);

  // 1. Check kill switch and consent BEFORE reading cache
  const access = await checkFeatureAndConsent(deps, {
    callerUserId: request.callerUserId,
    feature: 'moderation',
    provider: model.provider,
  });
  if (!access.ok) {
    return access;
  }

  const contentHash = hashPrompt(request.content);
  const cacheKey = `mod:${model.id}:${contentHash}`;

  // 2. Check result cache
  const cacheRes = await deps.resultCache.get(cacheKey);
  if (cacheRes.ok && cacheRes.value !== undefined) {
    try {
      const parsed = JSON.parse(cacheRes.value) as {
        flagged: boolean;
        categories: string[];
        categoryScores: Record<string, number>;
      };
      return ok({
        flagged: parsed.flagged,
        categories: parsed.categories,
        categoryScores: parsed.categoryScores,
        provider: model.provider,
        model: model.id,
        cached: true,
      });
    } catch {
      // If cached value is corrupted, proceed to fetch
    }
  }

  // 3. Reserve quota
  const reservationId = deps.newId();
  const reserved = await checkAndReserve(deps, {
    id: reservationId,
    callerService,
    callerUserId: request.callerUserId,
    feature: 'moderation',
    provider: model.provider,
    model: model.id,
    promptLengthChars: request.content.length,
    idempotencyKey: request.idempotencyKey,
  });

  if (!reserved.ok) {
    return reserved;
  }

  const ledgerId = reserved.value.id;

  // 4. Call provider
  const startTime = deps.clock.now().getTime();
  const providerResult = await deps.moderationProvider.moderate(request.content);
  const latencyMs = deps.clock.now().getTime() - startTime;

  if (!providerResult.ok) {
    if (!reserved.value.wasAlreadySettled) {
      await deps.usageStore.cancelUsage(ledgerId, providerResult.error.message);
    }
    return providerResult;
  }

  const { flagged, categories, categoryScores } = providerResult.value;

  // 5. Settle reservation (free tier: 0 micro-USD) if not already settled
  if (!reserved.value.wasAlreadySettled) {
    await deps.usageStore.settleUsage(ledgerId, 0, undefined, undefined, latencyMs);
  }

  // 6. Cache result (stores classification JSON only, NEVER raw content)
  await deps.resultCache.set(
    cacheKey,
    'moderation',
    model.provider,
    model.id,
    JSON.stringify({ flagged, categories, categoryScores }),
    CACHE_TTL_SECONDS,
  );

  return ok({
    flagged,
    categories,
    categoryScores,
    provider: model.provider,
    model: providerResult.value.model,
    cached: false,
  });
}
