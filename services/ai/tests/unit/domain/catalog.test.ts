import { describe, expect, it } from 'vitest';
import { defaultModelForFeature, KNOWN_MODELS } from '@ai/domain/catalog.js';

describe('AI Model Catalog', () => {
  it('omni-moderation-latest is free of cost', () => {
    const mod = KNOWN_MODELS['omni-moderation-latest'];
    expect(mod).toBeDefined();
    expect(mod?.pricing.inputPer1MTokens).toBe(0);
    expect(mod?.pricing.outputPer1MTokens).toBe(0);
  });

  it('gpt-4o-mini has accurate micro-USD pricing', () => {
    const gpt = KNOWN_MODELS['gpt-4o-mini'];
    expect(gpt).toBeDefined();
    // $0.15 / 1M input = 150,000 micro-USD
    expect(gpt?.pricing.inputPer1MTokens).toBe(150_000);
    // $0.60 / 1M output = 600,000 micro-USD
    expect(gpt?.pricing.outputPer1MTokens).toBe(600_000);
  });

  it('text-embedding-3-small has accurate micro-USD pricing', () => {
    const emb = KNOWN_MODELS['text-embedding-3-small'];
    expect(emb).toBeDefined();
    // $0.02 / 1M tokens = 20,000 micro-USD
    expect(emb?.pricing.inputPer1MTokens).toBe(20_000);
    expect(emb?.pricing.outputPer1MTokens).toBe(0);
  });

  it('selects correct default models per feature', () => {
    expect(defaultModelForFeature('moderation').id).toBe('omni-moderation-latest');
    expect(defaultModelForFeature('smart_reply').id).toBe('gpt-4o-mini');
    expect(defaultModelForFeature('summarize').id).toBe('gpt-4o-mini');
    expect(defaultModelForFeature('translate').id).toBe('gpt-4o-mini');
    expect(defaultModelForFeature('embedding').id).toBe('text-embedding-3-small');
    expect(defaultModelForFeature('transcription').id).toBe('whisper-1');
  });
});
