import { err, ok, type AppError, type Result } from '@ott/kernel';
import type { TextGenerationParams, TextProviderPort, TextProviderResult } from '@ai/application/ports.js';
import type { HttpExecutor } from './executor.js';
import type { OpenAiChatCompletionResponse, OpenAiChatMessage } from './types.js';

export const createTextAdapter = (executor: HttpExecutor, model = 'gpt-4o-mini'): TextProviderPort => ({
  async generateText(params: TextGenerationParams): Promise<Result<TextProviderResult, AppError>> {
    const messages: OpenAiChatMessage[] = [];

    if (params.systemPrompt) {
      messages.push({ role: 'system', content: params.systemPrompt });
    }
    messages.push({ role: 'user', content: params.prompt });

    const response = await executor.post<OpenAiChatCompletionResponse>({
      endpoint: '/chat/completions',
      body: {
        model,
        messages,
        max_completion_tokens: params.maxTokens ?? 256,
        temperature: params.temperature ?? 0.2,
      },
    });

    if (!response.ok) {
      return response;
    }

    const firstChoice = response.value.choices[0];
    if (!firstChoice) {
      return err({
        code: 'INTERNAL',
        message: 'OpenAI returned empty completion choices',
      });
    }

    const inputTokens = response.value.usage?.prompt_tokens ?? 0;
    const outputTokens = response.value.usage?.completion_tokens ?? 0;

    return ok({
      text: firstChoice.message.content.trim(),
      inputTokens,
      outputTokens,
      model: response.value.model || model,
    });
  },
});
