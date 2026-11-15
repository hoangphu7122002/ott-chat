export const AI_FEATURES = [
  'moderation',
  'smart_reply',
  'summarize',
  'translate',
  'embedding',
  'transcription',
] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

export const AI_PROVIDERS = ['openai', 'google'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export function isAiFeature(value: string): value is AiFeature {
  return (AI_FEATURES as readonly string[]).includes(value);
}

export function isAiProvider(value: string): value is AiProvider {
  return (AI_PROVIDERS as readonly string[]).includes(value);
}

/**
 * Business rule: Does this AI feature require explicit user opt-in consent?
 * - Moderation is mandatory for platform safety (TOS), no consent needed.
 * - Generative features (Smart Reply, Summarize, Translate, Transcription) process user data via 3rd party AI,
 *   so explicit consent with a privacy notice is required by law & policy.
 */
export function requiresUserConsent(feature: AiFeature): boolean {
  switch (feature) {
    case 'moderation':
      return false;
    case 'smart_reply':
    case 'summarize':
    case 'translate':
    case 'embedding':
    case 'transcription':
      return true;
  }
}

export type CapabilityType = 'moderation' | 'text' | 'embedding' | 'transcription';

export function capabilityForFeature(feature: AiFeature): CapabilityType {
  switch (feature) {
    case 'moderation':
      return 'moderation';
    case 'smart_reply':
    case 'summarize':
    case 'translate':
      return 'text';
    case 'embedding':
      return 'embedding';
    case 'transcription':
      return 'transcription';
  }
}
