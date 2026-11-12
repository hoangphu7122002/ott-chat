import { err, ok, unavailable, type AppError, type Result } from '@ott/kernel';
import type { ModerationProviderPort, ModerationProviderResult } from '@ai/application/ports.js';
import type { HttpExecutor } from './executor.js';
import { isRecord, parseBooleanRecord, parseNumberRecord, parseOptionalModel } from './guards.js';
import type { OpenAiModerationResponse, OpenAiModerationResult } from './types.js';

function parseOpenAiModerationResponse(raw: unknown): Result<OpenAiModerationResponse, AppError> {
  if (!isRecord(raw)) {
    return err(unavailable('OpenAI returned non-object moderation response'));
  }

  const id = raw['id'];
  const parsedModel = parseOptionalModel(raw['model']);
  const rawResults = raw['results'];
  if (typeof id !== 'string' || parsedModel === undefined || !Array.isArray(rawResults)) {
    return err(unavailable('OpenAI returned malformed moderation response'));
  }

  if (rawResults.length === 0) {
    return err(unavailable('OpenAI returned empty moderation results array'));
  }

  const results: OpenAiModerationResult[] = [];
  for (let i = 0; i < rawResults.length; i++) {
    const item: unknown = rawResults[i];
    if (!isRecord(item)) {
      return err(unavailable('OpenAI returned malformed moderation result'));
    }
    const flagged = item['flagged'];
    const categories = parseBooleanRecord(item['categories']);
    const categoryScores = parseNumberRecord(item['category_scores']);
    if (typeof flagged !== 'boolean' || categories === undefined || categoryScores === undefined) {
      return err(unavailable('OpenAI returned malformed moderation fields'));
    }
    results.push({
      flagged,
      categories,
      category_scores: categoryScores,
    });
  }

  return ok({
    id,
    model: parsedModel,
    results,
  });
}

export const createModerationAdapter = (
  executor: HttpExecutor,
  model = 'omni-moderation-latest',
): ModerationProviderPort => ({
  async moderate(text: string): Promise<Result<ModerationProviderResult, AppError>> {
    const response = await executor.post<OpenAiModerationResponse>({
      endpoint: '/moderations',
      body: {
        input: text,
        model,
      },
      parse: parseOpenAiModerationResponse,
    });

    if (!response.ok) {
      return response;
    }

    const first = response.value.results[0];
    if (!first) {
      return err(unavailable('OpenAI returned empty moderation results array'));
    }

    const activeCategories = Object.entries(first.categories)
      .filter(([, active]) => active)
      .map(([cat]) => cat);

    return ok({
      flagged: first.flagged,
      categories: activeCategories,
      categoryScores: {
        sexual: first.category_scores['sexual'],
        hate: first.category_scores['hate'],
        harassment: first.category_scores['harassment'],
        selfHarm: first.category_scores['self-harm'],
        sexualMinors: first.category_scores['sexual/minors'],
        hateThreatening: first.category_scores['hate/threatening'],
        violenceGraphic: first.category_scores['violence/graphic'],
        violence: first.category_scores['violence'],
        illicit: first.category_scores['illicit'],
        illicitViolent: first.category_scores['illicit/violent'],
      },
      model: response.value.model || model,
    });
  },
});
