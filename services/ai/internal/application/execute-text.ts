import { createHash } from 'node:crypto';
import { ok, type AppError, type Result } from '@ott/kernel';
import type { AiProvider, TextGenerateRequest, TextGenerateResponse } from '@ai/contract/api/ai.js';
import { calculateTextCost, defaultModelForFeature } from '@ai/domain/index.js';
import { checkAndReserve, checkFeatureAndConsent, type CheckAndReserveDeps } from './check-and-reserve.js';
import type { ResultCacheStore, TextProviderPort } from './ports.js';

export interface ExecuteTextDeps extends CheckAndReserveDeps {
  readonly textProvider: TextProviderPort;
  readonly resultCache: ResultCacheStore;
  readonly newId: () => string;
  readonly provider?: AiProvider | undefined;
}

const CACHE_TTL_SECONDS = 86_400; // 24 hours

function hashPrompt(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export async function executeText(
  deps: ExecuteTextDeps,
  request: TextGenerateRequest,
  callerService = 'chat',
): Promise<Result<TextGenerateResponse, AppError>> {
  const provider = deps.provider ?? 'openai';
  const model = defaultModelForFeature(request.feature, provider);

  // 1. Check kill switch and user consent BEFORE reading cache
  const access = await checkFeatureAndConsent(deps, {
    callerUserId: request.callerUserId,
    feature: request.feature,
    provider: model.provider,
  });
  if (!access.ok) {
    return access;
  }

  const promptHash = hashPrompt(`${request.systemPrompt ?? ''}\n${request.prompt}`);
  const cacheKey = `txt:${request.feature}:${model.id}:${promptHash}`;

  // 2. Check result cache
  const cacheRes = await deps.resultCache.get(cacheKey);
  if (cacheRes.ok && cacheRes.value !== undefined) {
    try {
      const parsed = JSON.parse(cacheRes.value) as {
        text: string;
        inputTokens: number;
        outputTokens: number;
      };
      return ok({
        text: parsed.text,
        inputTokens: parsed.inputTokens,
        outputTokens: parsed.outputTokens,
        provider: model.provider,
        model: model.id,
        cached: true,
      });
    } catch {
      // Fall through on corrupt cache
    }
  }

  // 3. Reserve worst-case quota (including systemPrompt and maxTokens)
  const reservationId = deps.newId();
  const totalPromptChars = request.prompt.length + (request.systemPrompt?.length ?? 0);
  const reserved = await checkAndReserve(deps, {
    id: reservationId,
    callerService,
    callerUserId: request.callerUserId,
    feature: request.feature,
    provider: model.provider,
    model: model.id,
    promptLengthChars: totalPromptChars,
    maxOutputTokens: request.maxTokens,
    idempotencyKey: request.idempotencyKey,
  });

  if (!reserved.ok) {
    return reserved;
  }

  const ledgerId = reserved.value.id;

  // 4. Call provider
  const startTime = deps.clock.now().getTime();
  const providerResult = await deps.textProvider.generateText({
    prompt: request.prompt,
    systemPrompt: request.systemPrompt,
    maxTokens: request.maxTokens,
    temperature: request.temperature,
  });
  const latencyMs = deps.clock.now().getTime() - startTime;

  if (!providerResult.ok) {
    if (!reserved.value.wasAlreadySettled) {
      await deps.usageStore.cancelUsage(ledgerId, providerResult.error.message);
    }
    return providerResult;
  }

  const { text, inputTokens, outputTokens } = providerResult.value;

  // 5. Calculate actual cost and settle if not already settled
  const actualCostMicroUsd = calculateTextCost(model.id, inputTokens, outputTokens);
  if (!reserved.value.wasAlreadySettled) {
    await deps.usageStore.settleUsage(ledgerId, actualCostMicroUsd, inputTokens, outputTokens, latencyMs);
  }

  // 6. Cache result
  await deps.resultCache.set(
    cacheKey,
    request.feature,
    model.provider,
    model.id,
    JSON.stringify({ text, inputTokens, outputTokens }),
    CACHE_TTL_SECONDS,
  );

  return ok({
    text,
    inputTokens,
    outputTokens,
    provider: model.provider,
    model: providerResult.value.model,
    cached: false,
  });
}
