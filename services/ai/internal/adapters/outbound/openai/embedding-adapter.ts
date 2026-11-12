import { err, ok, unavailable, type AppError, type Result } from '@ott/kernel';
import type { EmbeddingProviderPort, EmbeddingProviderResult } from '@ai/application/ports.js';
import type { HttpExecutor } from './executor.js';
import { isFiniteNumber, isRecord, parseOptionalModel } from './guards.js';
import type { OpenAiEmbeddingData, OpenAiEmbeddingResponse } from './types.js';

function parseEmbeddingUsage(
  rawUsage: unknown,
): { readonly valid: true; readonly usage?: OpenAiEmbeddingResponse['usage'] } | { readonly valid: false } {
  if (rawUsage === undefined) return { valid: true };
  if (!isRecord(rawUsage)) return { valid: false };
  const promptTokens = rawUsage['prompt_tokens'];
  const totalTokens = rawUsage['total_tokens'];
  if (!isFiniteNumber(promptTokens) || !isFiniteNumber(totalTokens)) {
    return { valid: false };
  }
  return {
    valid: true,
    usage: {
      prompt_tokens: promptTokens,
      total_tokens: totalTokens,
    },
  };
}

function parseOpenAiEmbeddingResponse(raw: unknown): Result<OpenAiEmbeddingResponse, AppError> {
  if (!isRecord(raw)) {
    return err(unavailable('OpenAI returned non-object embedding response'));
  }

  const parsedModel = parseOptionalModel(raw['model']);
  const rawData = raw['data'];
  if (parsedModel === undefined || !Array.isArray(rawData)) {
    return err(unavailable('OpenAI returned malformed embedding response'));
  }

  if (rawData.length === 0) {
    return err(unavailable('OpenAI returned empty embedding data array'));
  }

  const data: OpenAiEmbeddingData[] = [];
  for (let i = 0; i < rawData.length; i++) {
    const item: unknown = rawData[i];
    if (!isRecord(item)) {
      return err(unavailable('OpenAI returned malformed embedding item'));
    }
    const index = item['index'];
    const rawEmbedding = item['embedding'];
    if (!isFiniteNumber(index) || !Array.isArray(rawEmbedding) || rawEmbedding.length === 0) {
      return err(unavailable('OpenAI returned malformed embedding vector'));
    }
    const embedding: number[] = [];
    for (let j = 0; j < rawEmbedding.length; j++) {
      const value: unknown = rawEmbedding[j];
      if (!isFiniteNumber(value)) {
        return err(unavailable('OpenAI returned non-numeric embedding value'));
      }
      embedding.push(value);
    }
    data.push({ index, embedding });
  }

  const parsedUsage = parseEmbeddingUsage(raw['usage']);
  if (!parsedUsage.valid) {
    return err(unavailable('OpenAI returned malformed embedding usage'));
  }

  return ok({
    model: parsedModel,
    data,
    ...(parsedUsage.usage !== undefined ? { usage: parsedUsage.usage } : {}),
  });
}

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
      parse: parseOpenAiEmbeddingResponse,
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
