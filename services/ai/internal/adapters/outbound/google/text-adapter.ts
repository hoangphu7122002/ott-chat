import { err, ok, unavailable, type AppError, type Result } from '@ott/kernel';
import { ThinkingLevel } from '@google/genai/web';
import { GEMINI_THINKING_HEADROOM_TOKENS } from '@ai/domain/index.js';
import type { TextGenerationParams, TextProviderPort, TextProviderResult } from '@ai/application/ports.js';
import { supportsGoogleThinkingConfig, type GoogleGenAiExecutor } from './executor.js';

export const createGoogleTextAdapter = (
  executor: GoogleGenAiExecutor,
  model = 'gemini-3.8-flash',
  thinkingHeadroomTokens = GEMINI_THINKING_HEADROOM_TOKENS,
): TextProviderPort => ({
  async generateText(params: TextGenerationParams): Promise<Result<TextProviderResult, AppError>> {
    return executor.execute(async (client) => {
      const response = await client.models.generateContent({
        model,
        contents: params.prompt,
        config: {
          ...(params.systemPrompt !== undefined ? { systemInstruction: params.systemPrompt } : {}),
          // maxOutputTokens counts thinking too: the answer budget plus the
          // reasoning headroom, or a LOW-thinking call can spend it all and
          // return no text (finishReason MAX_TOKENS). A model the catalog gives
          // no headroom is sent no thinking config at all.
          maxOutputTokens: (params.maxTokens ?? 256) + thinkingHeadroomTokens,
          temperature: params.temperature ?? 0.2,
          ...(thinkingHeadroomTokens > 0 && supportsGoogleThinkingConfig(model)
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
        },
      });

      const rawText = response.text;
      if (typeof rawText !== 'string' || rawText.trim() === '') {
        return err(unavailable('Google GenAI returned empty text response'));
      }

      const inputTokens = response.usageMetadata?.promptTokenCount ?? 0;
      // Thinking is billed as output but reported apart from the answer; the
      // ledger settles what Google charges, so both count.
      const outputTokens =
        (response.usageMetadata?.candidatesTokenCount ?? 0) +
        (response.usageMetadata?.thoughtsTokenCount ?? 0);

      return ok({
        text: rawText.trim(),
        inputTokens,
        outputTokens,
        model: response.modelVersion || model,
      });
    });
  },
});
