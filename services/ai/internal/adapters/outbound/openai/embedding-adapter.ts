import { ok, type AppError, type Result } from '@ott/kernel';
import type { EmbeddingProviderPort, EmbeddingProviderResult } from '@ai/application/ports.js';
import type { HttpExecutor } from './executor.js';
import type { OpenAiEmbeddingResponse } from './types.js';

export const createEmbeddingAdapter = (
  executor: HttpExecutor,
  model = 'text-embedding-3-small',
): EmbeddingProviderPort => ({
  async generateEmbeddings(texts: readonly string[]): Promise<Result<EmbeddingProviderResult, AppError>> {
    const response = await executor.post<OpenAiEmbeddingResponse>({
      endpoint: '/embeddings',
      body: {
        model,
        input: texts,
      },
    });

    if (!response.ok) {
      return response;
    }

    const embeddings = response.value.data.map((item) => item.embedding);
    const totalTokens = response.value.usage?.total_tokens ?? 0;

    return ok({
      embeddings,
      totalTokens,
      model: response.value.model || model,
    });
  },
});
