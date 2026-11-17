import { err, ok, unavailable, type AppError, type Result } from '@ott/kernel';
import { isFiniteNumber } from '@ai/domain/index.js';
import type { EmbeddingProviderPort, EmbeddingProviderResult } from '@ai/application/ports.js';
import type { GoogleGenAiExecutor } from './executor.js';

export const createGoogleEmbeddingAdapter = (
  executor: GoogleGenAiExecutor,
  model = 'gemini-embedding-001',
): EmbeddingProviderPort => ({
  async generateEmbeddings(texts: readonly string[]): Promise<Result<EmbeddingProviderResult, AppError>> {
    if (texts.length === 0) {
      return err(unavailable('Embedding input texts must not be empty'));
    }

    return executor.execute(async (client) => {
      const response = await client.models.embedContent({
        model,
        contents: [...texts],
        // 768, as text-embedding-004 returned; gemini-embedding-001 defaults to 3072.
        config: { outputDimensionality: 768 },
      });

      const rawEmbeddings = response.embeddings;
      if (!Array.isArray(rawEmbeddings) || rawEmbeddings.length !== texts.length) {
        return err(unavailable('Google GenAI returned mismatched embedding count'));
      }

      const embeddings: number[][] = [];
      for (const item of rawEmbeddings) {
        const values = item.values;
        if (!Array.isArray(values) || values.length === 0) {
          return err(unavailable('Google GenAI returned empty embedding vector'));
        }
        const vector: number[] = [];
        for (const value of values) {
          if (!isFiniteNumber(value)) {
            return err(unavailable('Google GenAI returned non-numeric embedding value'));
          }
          vector.push(value);
        }
        embeddings.push(vector);
      }

      const totalChars = texts.reduce((sum, text) => sum + text.length, 0);
      const usageTotal = response.usageMetadata?.totalTokenCount;
      const totalTokens =
        isFiniteNumber(usageTotal) && usageTotal > 0 ? usageTotal : Math.max(1, Math.ceil(totalChars / 3));

      return ok({
        embeddings,
        totalTokens,
        model,
      });
    });
  },
});
