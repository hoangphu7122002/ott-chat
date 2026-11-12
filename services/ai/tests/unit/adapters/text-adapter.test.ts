import { describe, expect, it, vi } from 'vitest';
import { ErrorCode, type AppError, type Result } from '@ott/kernel';
import type { HttpExecutor, RequestOptions } from '@ai/adapters/outbound/openai/executor.js';
import { createTextAdapter } from '@ai/adapters/outbound/openai/text-adapter.js';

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

describe('createTextAdapter', () => {
  it('defaults temperature to 0.2 and max_completion_tokens to 256', async () => {
    const { executor, postSpy } = makeExecutor({
      id: 'cmp-1',
      model: 'gpt-4o-mini',
      choices: [{ index: 0, message: { role: 'assistant', content: 'Xin chao' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
    });
    const adapter = createTextAdapter(executor);

    const res = await adapter.generateText({ prompt: 'Hello' });
    expect(res).toEqual({
      ok: true,
      value: { text: 'Xin chao', inputTokens: 10, outputTokens: 2, model: 'gpt-4o-mini' },
    });
    expect(postSpy).toHaveBeenCalledWith({
      endpoint: '/chat/completions',
      body: {
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'Hello' }],
        max_completion_tokens: 256,
        temperature: 0.2,
      },
      parse: expect.any(Function),
    });
  });

  it('forwards explicit systemPrompt, maxTokens, and temperature overrides', async () => {
    const { executor, postSpy } = makeExecutor({
      id: 'cmp-2',
      model: 'gpt-4o-mini',
      choices: [{ index: 0, message: { role: 'assistant', content: 'Summary' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
    });
    const adapter = createTextAdapter(executor);

    await adapter.generateText({
      systemPrompt: 'Summarize',
      prompt: 'Speaker 1: hi',
      maxTokens: 800,
      temperature: 0.1,
    });

    expect(postSpy).toHaveBeenCalledWith({
      endpoint: '/chat/completions',
      body: {
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: 'Summarize' },
          { role: 'user', content: 'Speaker 1: hi' },
        ],
        max_completion_tokens: 800,
        temperature: 0.1,
      },
      parse: expect.any(Function),
    });
  });

  it('falls back to adapter default model when response omits model and usage', async () => {
    const { executor } = makeExecutor({
      id: 'cmp-3',
      choices: [{ message: { role: 'assistant', content: '  Trimmed reply  ' } }],
    });
    const adapter = createTextAdapter(executor, 'gpt-4o-mini');

    const res = await adapter.generateText({ prompt: 'Hello' });
    expect(res).toEqual({
      ok: true,
      value: { text: 'Trimmed reply', inputTokens: 0, outputTokens: 0, model: 'gpt-4o-mini' },
    });
  });

  it('fails closed with UNAVAILABLE on empty choices or malformed OpenAI completion payloads', async () => {
    const emptyChoices = createTextAdapter(
      makeExecutor({ id: 'cmp-empty', model: 'gpt-4o-mini', choices: [] }).executor,
    );
    const missingContent = createTextAdapter(
      makeExecutor({
        id: 'cmp-bad-msg',
        model: 'gpt-4o-mini',
        choices: [{ message: { role: 'assistant', content: null } }],
      }).executor,
    );
    const badUsage = createTextAdapter(
      makeExecutor({
        id: 'cmp-bad-usage',
        model: 'gpt-4o-mini',
        choices: [{ message: { role: 'assistant', content: 'ok' } }],
        usage: { prompt_tokens: '10', completion_tokens: 2, total_tokens: 12 },
      }).executor,
    );

    for (const adapter of [emptyChoices, missingContent, badUsage]) {
      const res = await adapter.generateText({ prompt: 'Hello' });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe(ErrorCode.Unavailable);
    }
  });
});
