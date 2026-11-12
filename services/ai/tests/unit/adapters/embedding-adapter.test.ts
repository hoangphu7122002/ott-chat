import { describe, expect, it, vi } from 'vitest';
import { ErrorCode, type AppError, type Result } from '@ott/kernel';
import type { HttpExecutor, RequestOptions } from '@ai/adapters/outbound/openai/executor.js';
import { createEmbeddingAdapter } from '@ai/adapters/outbound/openai/embedding-adapter.js';

function makeExecutor(rawResponse: unknown) {
  const postSpy = vi.fn<(options: RequestOptions<unknown>) => void>();
  const executor: HttpExecutor = {
    async post<T>(options: RequestOptions<T>): Promise<Result<T, AppError>> {
      postSpy(options);
      return options.parse(rawResponse);
    },
  };
  return { executor, postSpy };
}

describe('createEmbeddingAdapter', () => {
  it('parses valid OpenAI embedding response and handles omitted model/usage', async () => {
    const { executor, postSpy } = makeExecutor({
      data: [{ index: 0, embedding: [0.1, 0.2, 0.3] }],
    });
    const adapter = createEmbeddingAdapter(executor);

    const res = await adapter.generateEmbeddings(['hello']);
    expect(res).toEqual({
      ok: true,
      value: {
        embeddings: [[0.1, 0.2, 0.3]],
        totalTokens: 0,
        model: 'text-embedding-3-small',
      },
    });
    expect(postSpy).toHaveBeenCalledWith({
      endpoint: '/embeddings',
      body: { model: 'text-embedding-3-small', input: ['hello'] },
      parse: expect.any(Function),
    });
  });

  it('fails closed with UNAVAILABLE on empty data, non-numeric embeddings, or malformed usage', async () => {
    const emptyData = createEmbeddingAdapter(
      makeExecutor({ model: 'text-embedding-3-small', data: [] }).executor,
    );
    const badVector = createEmbeddingAdapter(
      makeExecutor({
        model: 'text-embedding-3-small',
        data: [{ index: 0, embedding: [0.1, 'bad'] }],
      }).executor,
    );
    const badUsage = createEmbeddingAdapter(
      makeExecutor({
        model: 'text-embedding-3-small',
        data: [{ index: 0, embedding: [0.1] }],
        usage: { prompt_tokens: 1, total_tokens: '1' },
      }).executor,
    );

    for (const adapter of [emptyData, badVector, badUsage]) {
      const res = await adapter.generateEmbeddings(['hello']);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe(ErrorCode.Unavailable);
    }
  });
});
