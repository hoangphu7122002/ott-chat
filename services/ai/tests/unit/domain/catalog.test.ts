import { describe, expect, it } from 'vitest';
import {
  defaultModelForFeature,
  KNOWN_MODELS,
  modelForFeature,
  resolveModelSelection,
} from '@ai/domain/catalog.js';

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

  it('selects correct default models per feature for openai and google', () => {
    expect(defaultModelForFeature('moderation').id).toBe('omni-moderation-latest');
    expect(defaultModelForFeature('smart_reply').id).toBe('gpt-4o-mini');
    expect(defaultModelForFeature('summarize').id).toBe('gpt-4o-mini');
    expect(defaultModelForFeature('translate').id).toBe('gpt-4o-mini');
    expect(defaultModelForFeature('embedding').id).toBe('text-embedding-3-small');
    expect(defaultModelForFeature('transcription').id).toBe('whisper-1');

    expect(defaultModelForFeature('moderation', 'google')).toMatchObject({
      id: 'gemini-3.8-flash',
      provider: 'google',
      pricing: { inputPer1MTokens: 0, outputPer1MTokens: 0 },
    });
    expect(defaultModelForFeature('smart_reply', 'google')).toMatchObject({
      id: 'gemini-3.8-flash',
      provider: 'google',
    });
    expect(defaultModelForFeature('summarize', 'google')).toMatchObject({
      id: 'gemini-3.8-flash',
      provider: 'google',
    });
    expect(defaultModelForFeature('translate', 'google')).toMatchObject({
      id: 'gemini-3.8-flash',
      provider: 'google',
    });
    expect(defaultModelForFeature('embedding', 'google')).toMatchObject({
      id: 'gemini-embedding-001',
      provider: 'google',
      pricing: { inputPer1MTokens: 150_000, outputPer1MTokens: 0 },
    });
    expect(defaultModelForFeature('transcription', 'google')).toMatchObject({
      id: 'gemini-3.8-flash',
      provider: 'google',
      capability: 'transcription',
    });
  });

  it('registers Google Gemini models with conservative micro-USD pricing', () => {
    expect(KNOWN_MODELS['gemini-3.8-flash']?.pricing).toEqual({
      inputPer1MTokens: 1_500_000,
      outputPer1MTokens: 7_500_000,
    });
    expect(KNOWN_MODELS['gemini-3.8-flash']?.thinkingHeadroomTokens).toBe(1024);
    expect(KNOWN_MODELS['gemini-3.8-flash-moderation']?.pricing).toEqual({
      inputPer1MTokens: 0,
      outputPer1MTokens: 0,
    });
    expect(KNOWN_MODELS['gemini-embedding-001']?.pricing).toEqual({
      inputPer1MTokens: 150_000,
      outputPer1MTokens: 0,
    });
    expect(KNOWN_MODELS['gemini-3.8-flash-transcription']?.provider).toBe('google');
  });

  describe('resolveModelSelection (AI_*_MODEL)', () => {
    it('keeps the provider defaults when nothing is configured', () => {
      const res = resolveModelSelection('google', { text: undefined, moderation: '', embedding: '  ' });
      expect(res.ok && res.value.text.id).toBe('gemini-3.8-flash');
      expect(res.ok && res.value.moderation).toBe(KNOWN_MODELS['gemini-3.8-flash-moderation']);
      expect(res.ok && res.value.embedding.id).toBe('gemini-embedding-001');
    });

    it('applies a configured catalog key, and features follow it', () => {
      const res = resolveModelSelection('openai', {
        text: 'gpt-4o-mini',
        embedding: 'text-embedding-3-small',
      });
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(modelForFeature('summarize', 'openai', res.value).id).toBe('gpt-4o-mini');
      expect(modelForFeature('embedding', 'openai', res.value).id).toBe('text-embedding-3-small');
    });

    it('refuses a model the catalog cannot price', () => {
      const res = resolveModelSelection('google', { text: 'gemini-9-ultra' });
      expect(res).toEqual({
        ok: false,
        error: expect.stringContaining("'gemini-9-ultra' is not in the catalog"),
      });
    });

    it("refuses another provider's model", () => {
      const res = resolveModelSelection('google', { text: 'gpt-4o-mini' });
      expect(res).toEqual({ ok: false, error: expect.stringContaining('belongs to openai') });
    });

    it('refuses a model of the wrong capability', () => {
      const res = resolveModelSelection('google', { embedding: 'gemini-3.8-flash' });
      expect(res).toEqual({
        ok: false,
        error: expect.stringContaining('is a text model, not a embedding model'),
      });
    });

    it('resolves Gemma 4 overrides under provider google', () => {
      const res = resolveModelSelection('google', {
        text: 'gemma-4-31b-it',
        moderation: 'gemma-4-31b-it-moderation',
      });
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.value.text.id).toBe('gemma-4-31b-it');
      expect(res.value.moderation.id).toBe('gemma-4-31b-it');
      expect(res.value.moderation.pricing).toEqual({ inputPer1MTokens: 0, outputPer1MTokens: 0 });
    });

    it('resolves Gemini 3.5 Flash-Lite overrides under provider google', () => {
      const res = resolveModelSelection('google', {
        text: 'gemini-3.5-flash-lite',
        moderation: 'gemini-3.5-flash-lite-moderation',
      });
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.value.text.id).toBe('gemini-3.5-flash-lite');
      expect(res.value.text.pricing).toEqual({ inputPer1MTokens: 300_000, outputPer1MTokens: 2_500_000 });
      expect(res.value.moderation.id).toBe('gemini-3.5-flash-lite');
      expect(res.value.moderation.pricing).toEqual({ inputPer1MTokens: 0, outputPer1MTokens: 0 });
    });
  });
});
