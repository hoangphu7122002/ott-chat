import { err, ok, type AppError, type Result } from '@ott/kernel';
import type { ModerationProviderPort, ModerationProviderResult } from '@ai/application/ports.js';
import type { HttpExecutor } from './executor.js';
import type { OpenAiModerationResponse } from './types.js';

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
    });

    if (!response.ok) {
      return response;
    }

    const first = response.value.results[0];
    if (!first) {
      return err({
        code: 'INTERNAL',
        message: 'OpenAI returned empty moderation results array',
      });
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
