import { ok, type AppError, type Result } from '@ott/kernel';
import type { AiProvider, EmbedRequest, EmbedResponse } from '@ai/contract/api/ai.js';
import { calculateEmbeddingCost, defaultModelForFeature } from '@ai/domain/index.js';
import { checkAndReserve, type CheckAndReserveDeps } from './check-and-reserve.js';
import type { EmbeddingProviderPort } from './ports.js';

export interface ExecuteEmbeddingDeps extends CheckAndReserveDeps {
  readonly embeddingProvider: EmbeddingProviderPort;
  readonly newId: () => string;
  readonly provider?: AiProvider | undefined;
}

export async function executeEmbedding(
  deps: ExecuteEmbeddingDeps,
  request: EmbedRequest,
  callerService = 'chat',
): Promise<Result<EmbedResponse, AppError>> {
  const provider = deps.provider ?? 'openai';
  const model = defaultModelForFeature('embedding', provider);
  const texts = Array.isArray(request.input) ? request.input : [request.input];
  const totalChars = texts.reduce((sum, t) => sum + t.length, 0);

  // 1. Check kill switch, consent, and reserve worst-case quota
  const reservationId = deps.newId();
  const reserved = await checkAndReserve(deps, {
    id: reservationId,
    callerService,
    callerUserId: request.callerUserId,
    feature: 'embedding',
    provider: model.provider,
    model: model.id,
    promptLengthChars: totalChars,
    idempotencyKey: request.idempotencyKey,
  });

  if (!reserved.ok) {
    return reserved;
  }

  const ledgerId = reserved.value.id;

  // 2. Call provider
  const startTime = deps.clock.now().getTime();
  const providerResult = await deps.embeddingProvider.generateEmbeddings(texts);
  const latencyMs = deps.clock.now().getTime() - startTime;

  if (!providerResult.ok) {
    if (!reserved.value.wasAlreadySettled) {
      await deps.usageStore.cancelUsage(ledgerId, providerResult.error.message);
    }
    return providerResult;
  }

  const { embeddings, totalTokens } = providerResult.value;

  // 3. Settle usage if not already settled
  const actualCostMicroUsd = calculateEmbeddingCost(model.id, totalTokens);
  if (!reserved.value.wasAlreadySettled) {
    await deps.usageStore.settleUsage(ledgerId, actualCostMicroUsd, totalTokens, 0, latencyMs);
  }

  return ok({
    embeddings,
    totalTokens,
    provider: model.provider,
    model: providerResult.value.model,
  });
}
