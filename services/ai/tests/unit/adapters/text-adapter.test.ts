import { describe, expect, it, vi } from 'vitest';
import { ok } from '@ott/kernel';
import type { HttpExecutor } from '@ai/adapters/outbound/openai/executor.js';
import { createTextAdapter } from '@ai/adapters/outbound/openai/text-adapter.js';

describe('createTextAdapter', () => {
  it('defaults temperature to 0.2 and max_completion_tokens to 256', async () => {
    const postSpy = vi.fn(async () =>
      ok({
        id: 'cmp-1',
        model: 'gpt-4o-mini',
        choices: [{ index: 0, message: { role: 'assistant', content: 'Xin chao' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
      }),
    );
    const executor: HttpExecutor = { post: postSpy as HttpExecutor['post'] };
    const adapter = createTextAdapter(executor);

    const res = await adapter.generateText({ prompt: 'Hello' });
    expect(res.ok).toBe(true);
    expect(postSpy).toHaveBeenCalledWith({
      endpoint: '/chat/completions',
      body: {
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'Hello' }],
        max_completion_tokens: 256,
        temperature: 0.2,
      },
    });
  });

  it('forwards explicit systemPrompt, maxTokens, and temperature overrides', async () => {
    const postSpy = vi.fn(async () =>
      ok({
        id: 'cmp-2',
        model: 'gpt-4o-mini',
        choices: [{ index: 0, message: { role: 'assistant', content: 'Summary' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
      }),
    );
    const executor: HttpExecutor = { post: postSpy as HttpExecutor['post'] };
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
    });
  });
});
