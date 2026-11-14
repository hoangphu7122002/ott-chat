import { err, ok, unavailable, type AppError, type Result } from '@ott/kernel';
import type { TextGenerationParams, TextProviderPort, TextProviderResult } from '@ai/application/ports.js';
import type { HttpExecutor } from './executor.js';
import { isFiniteNumber, isRecord, parseOptionalModel } from './guards.js';
import type { OpenAiChatCompletionResponse, OpenAiChatMessage } from './types.js';

function isChatRole(value: unknown): value is OpenAiChatMessage['role'] {
  return value === 'system' || value === 'user' || value === 'assistant';
}

function parseCompletionUsage(
  rawUsage: unknown,
):
  | { readonly valid: true; readonly usage?: OpenAiChatCompletionResponse['usage'] }
  | { readonly valid: false } {
  if (rawUsage === undefined) return { valid: true };
  if (!isRecord(rawUsage)) return { valid: false };
  const promptTokens = rawUsage['prompt_tokens'];
  const completionTokens = rawUsage['completion_tokens'];
  const totalTokens = rawUsage['total_tokens'];
  if (!isFiniteNumber(promptTokens) || !isFiniteNumber(completionTokens) || !isFiniteNumber(totalTokens)) {
    return { valid: false };
  }
  return {
    valid: true,
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: totalTokens,
    },
  };
}

function parseOpenAiChatCompletionResponse(raw: unknown): Result<OpenAiChatCompletionResponse, AppError> {
  if (!isRecord(raw)) {
    return err(unavailable('OpenAI returned non-object completion response'));
  }

  const id = raw['id'];
  const parsedModel = parseOptionalModel(raw['model']);
  const rawChoices = raw['choices'];
  if (typeof id !== 'string' || parsedModel === undefined || !Array.isArray(rawChoices)) {
    return err(unavailable('OpenAI returned malformed completion response'));
  }

  if (rawChoices.length === 0) {
    return err(unavailable('OpenAI returned empty completion choices'));
  }

  const choices: { readonly message: OpenAiChatMessage; readonly finish_reason?: string }[] = [];
  for (let i = 0; i < rawChoices.length; i++) {
    const choice: unknown = rawChoices[i];
    if (!isRecord(choice) || !isRecord(choice['message'])) {
      return err(unavailable('OpenAI returned malformed completion choice'));
    }
    const role = choice['message']['role'];
    const content = choice['message']['content'];
    const finishReason = choice['finish_reason'];
    if (!isChatRole(role) || typeof content !== 'string') {
      return err(unavailable('OpenAI returned malformed completion message'));
    }
    if (finishReason !== undefined && finishReason !== null && typeof finishReason !== 'string') {
      return err(unavailable('OpenAI returned malformed completion finish_reason'));
    }
    choices.push({
      message: { role, content },
      ...(typeof finishReason === 'string' ? { finish_reason: finishReason } : {}),
    });
  }

  const parsedUsage = parseCompletionUsage(raw['usage']);
  if (!parsedUsage.valid) {
    return err(unavailable('OpenAI returned malformed completion usage'));
  }

  return ok({
    id,
    model: parsedModel,
    choices,
    ...(parsedUsage.usage !== undefined ? { usage: parsedUsage.usage } : {}),
  });
}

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
      parse: parseOpenAiChatCompletionResponse,
    });

    if (!response.ok) {
      return response;
    }

    const firstChoice = response.value.choices[0];
    if (!firstChoice) {
      return err(unavailable('OpenAI returned empty completion choices'));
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
