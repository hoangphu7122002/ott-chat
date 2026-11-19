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
  /**
   * Thinking models count their reasoning against `maxOutputTokens`. The
   * adapter adds this many tokens on top of the caller's answer budget, and the
   * worst-case cost reserves them, so a short answer is never starved by its
   * own reasoning (an empty response) and the ledger never under-reserves.
   */
  readonly thinkingHeadroomTokens?: number;
}

/**
 * Reasoning budget for Gemini 3.x text calls, which run at thinking level LOW
 * (MINIMAL is rejected by 3.8 Flash; the default, MEDIUM, is slower and costlier
 * for translate/summarize than the answer is worth).
 */
export const GEMINI_THINKING_HEADROOM_TOKENS = 1024;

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
  // Google pricing, Standard paid tier. Gemini 3.8 Flash is $0.75 / $3.75 per 1M
  // until 2026-12-31 and $1.50 / $7.50 from 2027-01-01; the ledger uses the
  // later price so the guardrails stay conservative across the change. Output
  // includes thinking tokens. gemini-2.5-flash is refused to keys created after
  // its retirement (404 "no longer available to new users", 2026-11).
  'gemini-3.8-flash': {
    id: 'gemini-3.8-flash',
    provider: 'google',
    capability: 'text',
    pricing: { inputPer1MTokens: 1_500_000, outputPer1MTokens: 7_500_000 },
    contextWindowTokens: 1_048_576,
    defaultMaxOutputTokens: 256,
    thinkingHeadroomTokens: GEMINI_THINKING_HEADROOM_TOKENS,
  },
  'gemini-3.8-flash-moderation': {
    id: 'gemini-3.8-flash',
    provider: 'google',
    capability: 'moderation',
    // Rule 20: Moderation is free to user quota
    pricing: { inputPer1MTokens: 0, outputPer1MTokens: 0 },
    contextWindowTokens: 1_048_576,
  },
  'gemini-embedding-001': {
    id: 'gemini-embedding-001',
    provider: 'google',
    capability: 'embedding',
    // $0.15 / 1M input tokens. Asked for 768 dimensions (the adapter), the size
    // text-embedding-004 returned, rather than its 3072 default.
    pricing: { inputPer1MTokens: 150_000, outputPer1MTokens: 0 },
    contextWindowTokens: 2_048,
  },
  'gemini-3.8-flash-transcription': {
    id: 'gemini-3.8-flash',
    provider: 'google',
    capability: 'transcription',
    // Stand-in (execution deferred per AGENTS.md Rule 10)
    pricing: { inputPer1MTokens: 1_500_000, outputPer1MTokens: 7_500_000 },
    contextWindowTokens: 1_048_576,
  },
  // Google Gemini 3.5 Flash-Lite: fast low-latency tier supporting thinkingLevel=LOW.
  'gemini-3.5-flash-lite': {
    id: 'gemini-3.5-flash-lite',
    provider: 'google',
    capability: 'text',
    pricing: { inputPer1MTokens: 300_000, outputPer1MTokens: 2_500_000 },
    contextWindowTokens: 1_048_576,
    defaultMaxOutputTokens: 256,
    thinkingHeadroomTokens: GEMINI_THINKING_HEADROOM_TOKENS,
  },
  'gemini-3.5-flash-lite-moderation': {
    id: 'gemini-3.5-flash-lite',
    provider: 'google',
    capability: 'moderation',
    // Rule 20: Moderation is free to user quota
    pricing: { inputPer1MTokens: 0, outputPer1MTokens: 0 },
    contextWindowTokens: 1_048_576,
  },
  // Gemma 4 models hosted on Google Gemini API; emit thought tokens (`thinking: true`)
  // and count them against maxOutputTokens, so they carry thinkingHeadroomTokens.
  'gemma-4-31b-it': {
    id: 'gemma-4-31b-it',
    provider: 'google',
    capability: 'text',
    pricing: { inputPer1MTokens: 150_000, outputPer1MTokens: 600_000 },
    contextWindowTokens: 262_144,
    defaultMaxOutputTokens: 256,
    thinkingHeadroomTokens: GEMINI_THINKING_HEADROOM_TOKENS,
  },
  'gemma-4-26b-a4b-it': {
    id: 'gemma-4-26b-a4b-it',
    provider: 'google',
    capability: 'text',
    pricing: { inputPer1MTokens: 150_000, outputPer1MTokens: 600_000 },
    contextWindowTokens: 262_144,
    defaultMaxOutputTokens: 256,
    thinkingHeadroomTokens: GEMINI_THINKING_HEADROOM_TOKENS,
  },
  'gemma-4-31b-it-moderation': {
    id: 'gemma-4-31b-it',
    provider: 'google',
    capability: 'moderation',
    // Rule 20: Moderation is free to user quota
    pricing: { inputPer1MTokens: 0, outputPer1MTokens: 0 },
    contextWindowTokens: 262_144,
  },
};

export function defaultModelForFeature(feature: AiFeature, provider: AiProvider = 'openai'): ModelInfo {
  if (provider === 'google') {
    switch (feature) {
      case 'moderation':
        return KNOWN_MODELS['gemini-3.8-flash-moderation']!;
      case 'smart_reply':
      case 'summarize':
      case 'translate':
        return KNOWN_MODELS['gemini-3.8-flash']!;
      case 'embedding':
        return KNOWN_MODELS['gemini-embedding-001']!;
      case 'transcription':
        return KNOWN_MODELS['gemini-3.8-flash-transcription']!;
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

/** The model each kind of call uses, fixed once per cold start. */
export interface ModelSelection {
  readonly text: ModelInfo;
  readonly moderation: ModelInfo;
  readonly embedding: ModelInfo;
  readonly transcription: ModelInfo;
}

/** Catalog keys chosen by configuration (env); an absent one keeps the provider's default. */
export interface ModelOverrides {
  readonly text?: string | undefined;
  readonly moderation?: string | undefined;
  readonly embedding?: string | undefined;
}

/**
 * Builds the selection for `provider`, applying `overrides`. Each override must
 * name a catalog entry of that provider and capability: the catalog carries the
 * price the cost guardrails reserve and settle, so a model it does not know is
 * refused rather than run unpriced. Text and embedding entries must also be
 * keyed by their own id, which is what settlement looks prices up by.
 */
export function resolveModelSelection(
  provider: AiProvider,
  overrides: ModelOverrides = {},
): { ok: true; value: ModelSelection } | { ok: false; error: string } {
  const pick = (slot: 'text' | 'moderation' | 'embedding', fallback: ModelInfo): ModelInfo | string => {
    const key = overrides[slot]?.trim();
    if (key === undefined || key === '') return fallback;
    const model = KNOWN_MODELS[key];
    if (model === undefined) {
      return `${slot} model '${key}' is not in the catalog (services/ai/internal/domain/catalog.ts) — add it with its price first`;
    }
    if (model.provider !== provider) {
      return `${slot} model '${key}' belongs to ${model.provider}, but the active provider is ${provider}`;
    }
    if (model.capability !== slot) {
      return `'${key}' is a ${model.capability} model, not a ${slot} model`;
    }
    if (slot !== 'moderation' && model.id !== key) {
      return `${slot} model '${key}' must be keyed by its id '${model.id}'`;
    }
    return model;
  };

  const text = pick('text', defaultModelForFeature('translate', provider));
  const moderation = pick('moderation', defaultModelForFeature('moderation', provider));
  const embedding = pick('embedding', defaultModelForFeature('embedding', provider));
  for (const picked of [text, moderation, embedding]) {
    if (typeof picked === 'string') return { ok: false, error: picked };
  }

  return {
    ok: true,
    value: {
      text: text as ModelInfo,
      moderation: moderation as ModelInfo,
      embedding: embedding as ModelInfo,
      transcription: defaultModelForFeature('transcription', provider),
    },
  };
}

/** The model a feature runs on: the configured selection when there is one, else the provider default. */
export function modelForFeature(
  feature: AiFeature,
  provider: AiProvider = 'openai',
  selection?: ModelSelection,
): ModelInfo {
  if (selection === undefined) return defaultModelForFeature(feature, provider);
  switch (feature) {
    case 'moderation':
      return selection.moderation;
    case 'smart_reply':
    case 'summarize':
    case 'translate':
      return selection.text;
    case 'embedding':
      return selection.embedding;
    case 'transcription':
      return selection.transcription;
  }
}
