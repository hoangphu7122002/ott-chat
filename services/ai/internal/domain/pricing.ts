import type { AiFeature, AiProvider } from './feature.js';
import { KNOWN_MODELS, modelForFeature, type ModelSelection } from './catalog.js';

/**
 * All monetary amounts are non-negative integers in micro-USD (1 USD = 1,000,000 micro-USD).
 * Uses integer math with ceiling rounding to never under-charge against budget.
 */

export function calculateTextCost(modelId: string, inputTokens: number, outputTokens: number): number {
  const model = KNOWN_MODELS[modelId];
  if (!model) return 0;
  const inputCost = Math.ceil((inputTokens * model.pricing.inputPer1MTokens) / 1_000_000);
  const outputCost = Math.ceil((outputTokens * model.pricing.outputPer1MTokens) / 1_000_000);
  return inputCost + outputCost;
}

export function calculateEmbeddingCost(modelId: string, tokens: number): number {
  const model = KNOWN_MODELS[modelId];
  if (!model) return 0;
  return Math.ceil((tokens * model.pricing.inputPer1MTokens) / 1_000_000);
}

/**
 * Estimates worst-case cost before making an upstream LLM call so the atomic
 * reservation can hold sufficient quota.
 */
export function estimateWorstCaseCost(
  feature: AiFeature,
  promptLengthChars: number,
  maxOutputTokens?: number,
  provider: AiProvider = 'openai',
  selection?: ModelSelection,
): number {
  const model = modelForFeature(feature, provider, selection);
  if (model.pricing.inputPer1MTokens === 0 && model.pricing.outputPer1MTokens === 0) {
    return 0;
  }

  // Conservative rule of thumb: 1 token ~= 3 characters for UTF-8/multilingual text
  const estimatedInputTokens = Math.max(1, Math.ceil(promptLengthChars / 3));

  let expectedMaxOutputTokens = maxOutputTokens ?? 100;
  if (maxOutputTokens === undefined) {
    if (feature === 'summarize' || feature === 'translate' || feature === 'smart_reply') {
      expectedMaxOutputTokens = 1000;
    } else if (feature === 'embedding') {
      expectedMaxOutputTokens = 0;
    }
  }

  // Reasoning tokens are billed as output and the adapter allows this many on top.
  expectedMaxOutputTokens += model.thinkingHeadroomTokens ?? 0;

  const totalMicroUsdExact =
    (estimatedInputTokens * model.pricing.inputPer1MTokens +
      expectedMaxOutputTokens * model.pricing.outputPer1MTokens) /
    1_000_000;

  return Math.max(1, Math.ceil(totalMicroUsdExact * 1.1));
}
