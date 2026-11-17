import { describe, expect, it, vi } from 'vitest';
import type { EmbedContentResponse } from '@google/genai/web';
import { ErrorCode, type AppError, type Result } from '@ott/kernel';
import type { GoogleGenAiExecutor, GoogleGenAiSdkClient } from '@ai/adapters/outbound/google/executor.js';
import { createGoogleEmbeddingAdapter } from '@ai/adapters/outbound/google/embedding-adapter.js';

function makeExecutor(response: Partial<EmbedContentResponse>) {
  const embedContent = vi.fn(async () => response as EmbedContentResponse);
  const fakeClient: GoogleGenAiSdkClient = {
    models: {
      generateContent: vi.fn(),
      embedContent,
    },
  };
  const executor: GoogleGenAiExecutor = {
    async execute<T>(operation: (client: GoogleGenAiSdkClient) => Promise<Result<T, AppError>>) {
      return operation(fakeClient);
    },
  };
  return { executor, embedContent };
}

describe('createGoogleEmbeddingAdapter', () => {
  it('calls models.embedContent with batch contents and validates vectors', async () => {
    const { executor, embedContent } = makeExecutor({
      embeddings: [{ values: [0.1, 0.2, 0.3] }, { values: [0.4, 0.5, 0.6] }],
      usageMetadata: { totalTokenCount: 18 },
    });

    const adapter = createGoogleEmbeddingAdapter(executor);
    const res = await adapter.generateEmbeddings(['hello', 'world']);

    expect(res).toEqual({
      ok: true,
      value: {
        embeddings: [
          [0.1, 0.2, 0.3],
          [0.4, 0.5, 0.6],
        ],
        totalTokens: 18,
        model: 'gemini-embedding-001',
      },
    });
    expect(embedContent).toHaveBeenCalledWith({
      model: 'gemini-embedding-001',
      contents: ['hello', 'world'],
      config: { outputDimensionality: 768 },
    });
  });

  it('estimates conservative totalTokens when usageMetadata is absent', async () => {
    const { executor } = makeExecutor({
      embeddings: [{ values: [0.25, 0.75] }],
    });

    const adapter = createGoogleEmbeddingAdapter(executor);
    const res = await adapter.generateEmbeddings(['123456789']); // 9 chars -> ceil(9/3) = 3

    expect(res).toEqual({
      ok: true,
      value: {
        embeddings: [[0.25, 0.75]],
        totalTokens: 3,
        model: 'gemini-embedding-001',
      },
    });
  });

  it('fails closed with UNAVAILABLE on mismatched count or malformed vectors', async () => {
    const mismatched = createGoogleEmbeddingAdapter(
      makeExecutor({ embeddings: [{ values: [0.1] }] }).executor,
    );
    const emptyVec = createGoogleEmbeddingAdapter(makeExecutor({ embeddings: [{ values: [] }] }).executor);
    const nanVec = createGoogleEmbeddingAdapter(
      makeExecutor({ embeddings: [{ values: [Number.NaN] }] }).executor,
    );

    const r1 = await mismatched.generateEmbeddings(['a', 'b']);
    const r2 = await emptyVec.generateEmbeddings(['a']);
    const r3 = await nanVec.generateEmbeddings(['a']);

    for (const res of [r1, r2, r3]) {
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe(ErrorCode.Unavailable);
    }
  });
});
