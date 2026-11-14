import { describe, expect, it, vi } from 'vitest';
import { ErrorCode, type AppError, type Result } from '@ott/kernel';
import type { HttpExecutor, RequestOptions } from '@ai/adapters/outbound/openai/executor.js';
import { createModerationAdapter } from '@ai/adapters/outbound/openai/moderation-adapter.js';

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

describe('createModerationAdapter', () => {
  it('parses valid OpenAI moderation payload and falls back to default model when omitted', async () => {
    const { executor, postSpy } = makeExecutor({
      id: 'mod-1',
      results: [
        {
          flagged: true,
          categories: { hate: true, violence: false },
          category_scores: { hate: 0.91, violence: 0.02 },
        },
      ],
    });
    const adapter = createModerationAdapter(executor);

    const res = await adapter.moderate('unsafe text');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.flagged).toBe(true);
      expect(res.value.categories).toEqual(['hate']);
      expect(res.value.categoryScores.hate).toBe(0.91);
      expect(res.value.categoryScores.violence).toBe(0.02);
      expect(res.value.model).toBe('omni-moderation-latest');
    }
    expect(postSpy).toHaveBeenCalledWith({
      endpoint: '/moderations',
      body: { input: 'unsafe text', model: 'omni-moderation-latest' },
      parse: expect.any(Function),
    });
  });

  it('fails closed with UNAVAILABLE on empty results or malformed moderation payloads', async () => {
    const emptyResults = createModerationAdapter(
      makeExecutor({ id: 'mod-empty', model: 'omni-moderation-latest', results: [] }).executor,
    );
    const badFlagged = createModerationAdapter(
      makeExecutor({
        id: 'mod-bad-flagged',
        model: 'omni-moderation-latest',
        results: [{ flagged: 'yes', categories: {}, category_scores: {} }],
      }).executor,
    );
    const badScores = createModerationAdapter(
      makeExecutor({
        id: 'mod-bad-scores',
        model: 'omni-moderation-latest',
        results: [{ flagged: false, categories: { hate: false }, category_scores: { hate: '0.1' } }],
      }).executor,
    );

    for (const adapter of [emptyResults, badFlagged, badScores]) {
      const res = await adapter.moderate('hello');
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe(ErrorCode.Unavailable);
    }
  });
});
