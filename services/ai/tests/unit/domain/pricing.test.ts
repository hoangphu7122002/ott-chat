import { describe, expect, it } from 'vitest';
import { resolveModelSelection } from '@ai/domain/catalog.js';
import { calculateEmbeddingCost, calculateTextCost, estimateWorstCaseCost } from '@ai/domain/pricing.js';

describe('AI Pricing Calculation', () => {
  it('moderation cost is always 0', () => {
    expect(estimateWorstCaseCost('moderation', 1000)).toBe(0);
  });

  it('calculates text cost with integer micro-USD math', () => {
    // 1000 input tokens on gpt-4o-mini (150,000 / 1M) = 150 micro-USD
    // 500 output tokens on gpt-4o-mini (600,000 / 1M) = 300 micro-USD
    const cost = calculateTextCost('gpt-4o-mini', 1000, 500);
    expect(cost).toBe(450);
  });

  it('calculates large token volumes accurately', () => {
    // 1,000,000 input tokens = 150,000 micro-USD ($0.15)
    // 1,000,000 output tokens = 600,000 micro-USD ($0.60)
    const cost = calculateTextCost('gpt-4o-mini', 1_000_000, 1_000_000);
    expect(cost).toBe(750_000);
  });

  it('calculates embedding cost with integer micro-USD math', () => {
    // 500,000 tokens on text-embedding-3-small (20,000 / 1M) = 10,000 micro-USD ($0.01)
    const cost = calculateEmbeddingCost('text-embedding-3-small', 500_000);
    expect(cost).toBe(10_000);
  });

  it('estimates conservative worst-case cost for paid features', () => {
    const replyWorst = estimateWorstCaseCost('smart_reply', 300); // ~100 input tokens
    expect(replyWorst).toBeGreaterThan(0);

    const summarizeWorst = estimateWorstCaseCost('summarize', 60_000); // ~20,000 input tokens
    expect(summarizeWorst).toBeGreaterThan(replyWorst);
  });

  it('estimates google gemini-3.8-flash worst-case cost using Google pricing', () => {
    const openAiWorst = estimateWorstCaseCost('summarize', 3000, undefined, 'openai');
    const googleWorst = estimateWorstCaseCost('summarize', 3000, undefined, 'google');
    // 1000 input ($1.50/1M = 1500) + (1000 answer + 1024 thinking headroom) output
    // ($7.50/1M = 15180) => ceil(16680 * 1.1) = 18348
    expect(googleWorst).toBe(18_348);
    expect(estimateWorstCaseCost('smart_reply', 3000, undefined, 'google')).toBe(18_348);
    expect(googleWorst).toBeGreaterThan(openAiWorst);
    expect(estimateWorstCaseCost('moderation', 3000, undefined, 'google')).toBe(0);
  });

  it('prices the configured model, not the provider default', () => {
    const selection = resolveModelSelection('google', {});
    if (!selection.ok) throw new Error(selection.error);
    const cheaper = {
      ...selection.value,
      text: { ...selection.value.text, pricing: { inputPer1MTokens: 0, outputPer1MTokens: 0 } },
    };
    expect(estimateWorstCaseCost('summarize', 3000, undefined, 'google', cheaper)).toBe(0);
    expect(estimateWorstCaseCost('summarize', 3000, undefined, 'google', selection.value)).toBe(18_348);
  });
});
