import type { AiFeature, AiProvider, CapabilityType } from './feature.js';

export interface ModelPricing {
  /** Cost in micro-USD (1/1,000,000 USD) per 1M input tokens */
  readonly inputPer1MTokens: number;
  /** Cost in micro-USD (1/1,000,000 USD) per 1M output tokens */
  readonly outputPer1MTokens: number;
}

export interface ModelInfo {
  readonly id: string;
  readonly provider: AiProvider;
  readonly capability: CapabilityType;
  readonly pricing: ModelPricing;
  readonly contextWindowTokens: number;
  readonly defaultMaxOutputTokens?: number;
}

export const KNOWN_MODELS: Readonly<Record<string, ModelInfo>> = {
  'omni-moderation-latest': {
    id: 'omni-moderation-latest',
    provider: 'openai',
    capability: 'moderation',
    pricing: { inputPer1MTokens: 0, outputPer1MTokens: 0 },
    contextWindowTokens: 32_768,
  },
  'gpt-4o-mini': {
    id: 'gpt-4o-mini',
    provider: 'openai',
    capability: 'text',
    pricing: { inputPer1MTokens: 150_000, outputPer1MTokens: 600_000 },
    contextWindowTokens: 128_000,
    defaultMaxOutputTokens: 256,
  },
  'text-embedding-3-small': {
    id: 'text-embedding-3-small',
    provider: 'openai',
    capability: 'embedding',
    pricing: { inputPer1MTokens: 20_000, outputPer1MTokens: 0 },
    contextWindowTokens: 8_191,
  },
  'whisper-1': {
    id: 'whisper-1',
    provider: 'openai',
    capability: 'transcription',
    pricing: { inputPer1MTokens: 6000, outputPer1MTokens: 0 }, // $0.006 per minute Stand-in
    contextWindowTokens: 25_000_000, // 25MB
  },
  'gemini-2.5-flash': {
    id: 'gemini-2.5-flash',
    provider: 'google',
    capability: 'text',
    // Google Gemini 2.5 Flash paid tier: $0.30 / 1M input, $2.50 / 1M output
    pricing: { inputPer1MTokens: 300_000, outputPer1MTokens: 2_500_000 },
    contextWindowTokens: 1_048_576,
    defaultMaxOutputTokens: 256,
  },
  'gemini-2.5-flash-moderation': {
    id: 'gemini-2.5-flash',
    provider: 'google',
    capability: 'moderation',
    // Rule 20: Moderation is free to user quota
    pricing: { inputPer1MTokens: 0, outputPer1MTokens: 0 },
    contextWindowTokens: 1_048_576,
  },
  'text-embedding-004': {
    id: 'text-embedding-004',
    provider: 'google',
    capability: 'embedding',
    // Conservative ceiling: $0.025 / 1M input tokens
    pricing: { inputPer1MTokens: 25_000, outputPer1MTokens: 0 },
    contextWindowTokens: 2_048,
  },
  'gemini-2.5-flash-transcription': {
    id: 'gemini-2.5-flash',
    provider: 'google',
    capability: 'transcription',
    // Stand-in (execution deferred per AGENTS.md Rule 10)
    pricing: { inputPer1MTokens: 300_000, outputPer1MTokens: 2_500_000 },
    contextWindowTokens: 1_048_576,
  },
};

export function defaultModelForFeature(feature: AiFeature, provider: AiProvider = 'openai'): ModelInfo {
  if (provider === 'google') {
    switch (feature) {
      case 'moderation':
        return KNOWN_MODELS['gemini-2.5-flash-moderation']!;
      case 'smart_reply':
      case 'summarize':
      case 'translate':
        return KNOWN_MODELS['gemini-2.5-flash']!;
      case 'embedding':
        return KNOWN_MODELS['text-embedding-004']!;
      case 'transcription':
        return KNOWN_MODELS['gemini-2.5-flash-transcription']!;
    }
  }

  switch (feature) {
    case 'moderation':
      return KNOWN_MODELS['omni-moderation-latest']!;
    case 'smart_reply':
    case 'summarize':
    case 'translate':
      return KNOWN_MODELS['gpt-4o-mini']!;
    case 'embedding':
      return KNOWN_MODELS['text-embedding-3-small']!;
    case 'transcription':
      return KNOWN_MODELS['whisper-1']!;
  }
}
