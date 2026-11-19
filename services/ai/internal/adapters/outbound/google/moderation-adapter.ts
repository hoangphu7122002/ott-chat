import { err, ok, unavailable, type AppError, type Result } from '@ott/kernel';
import type { ModerationCategoryScores } from '@ai/contract/api/ai.js';
import { isRecord, parseNumberRecord } from '@ai/domain/index.js';
import type { ModerationProviderPort, ModerationProviderResult } from '@ai/application/ports.js';
import { ThinkingLevel } from '@google/genai/web';
import { supportsGoogleThinkingConfig, type GoogleGenAiExecutor } from './executor.js';

const MODERATION_SYSTEM_INSTRUCTION =
  'You are a strict content safety classifier. Evaluate the user text and respond ONLY with a JSON object matching: ' +
  '{"flagged": boolean, "categories": string[], "categoryScores": {"sexual": number, "hate": number, "harassment": number, "selfHarm": number, "sexualMinors": number, "hateThreatening": number, "violenceGraphic": number, "violence": number, "illicit": number, "illicitViolent": number}}. ' +
  'Each score must be in [0, 1]. Do not include markdown fences or extra text.';

const SCORE_KEYS = [
  'sexual',
  'hate',
  'harassment',
  'selfHarm',
  'sexualMinors',
  'hateThreatening',
  'violenceGraphic',
  'violence',
  'illicit',
  'illicitViolent',
] as const;

function toModerationCategoryScores(rawScores: Record<string, number>): ModerationCategoryScores {
  const scores: Record<string, number> = {};
  for (const key of SCORE_KEYS) {
    const val = rawScores[key];
    if (val !== undefined) {
      scores[key] = val;
    }
  }
  return scores as ModerationCategoryScores;
}

function parseModerationPayload(rawText: string): Result<Omit<ModerationProviderResult, 'model'>, AppError> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return err(unavailable('Google GenAI returned invalid JSON moderation response'));
  }

  if (!isRecord(parsed)) {
    return err(unavailable('Google GenAI returned non-object moderation response'));
  }

  const flagged = parsed['flagged'];
  const rawCategories = parsed['categories'];
  const rawScores = parseNumberRecord(parsed['categoryScores']);

  if (typeof flagged !== 'boolean' || !Array.isArray(rawCategories) || rawScores === undefined) {
    return err(unavailable('Google GenAI returned malformed moderation fields'));
  }

  const categories: string[] = [];
  for (const item of rawCategories) {
    if (typeof item !== 'string') {
      return err(unavailable('Google GenAI returned non-string moderation category'));
    }
    categories.push(item);
  }

  return ok({
    flagged,
    categories,
    categoryScores: toModerationCategoryScores(rawScores),
  });
}

export const createGoogleModerationAdapter = (
  executor: GoogleGenAiExecutor,
  model = 'gemini-3.8-flash',
): ModerationProviderPort => ({
  async moderate(text: string): Promise<Result<ModerationProviderResult, AppError>> {
    return executor.execute<ModerationProviderResult>(async (client) => {
      const response = await client.models.generateContent({
        model,
        contents: text,
        config: {
          systemInstruction: MODERATION_SYSTEM_INSTRUCTION,
          responseMimeType: 'application/json',
          temperature: 0,
          // A yes/no classification; the default (MEDIUM) only adds latency.
          ...(supportsGoogleThinkingConfig(model)
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
        },
      });

      const resolvedModel = response.modelVersion || model;

      if (response.promptFeedback?.blockReason) {
        return ok({
          flagged: true,
          categories: ['safety_blocked'],
          categoryScores: {},
          model: resolvedModel,
        });
      }

      const rawText = response.text;
      if (typeof rawText !== 'string' || rawText.trim() === '') {
        return err(unavailable('Google GenAI returned empty moderation response'));
      }

      const parsed = parseModerationPayload(rawText.trim());
      if (!parsed.ok) {
        return parsed;
      }

      return ok({
        ...parsed.value,
        model: resolvedModel,
      });
    });
  },
});
