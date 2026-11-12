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
};

export function defaultModelForFeature(feature: AiFeature): ModelInfo {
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
