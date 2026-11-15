import { err, ok, unavailable, type AppError, type Result } from '@ott/kernel';
import type { TextGenerationParams, TextProviderPort, TextProviderResult } from '@ai/application/ports.js';
import type { GoogleGenAiExecutor } from './executor.js';

export const createGoogleTextAdapter = (
  executor: GoogleGenAiExecutor,
  model = 'gemini-2.5-flash',
): TextProviderPort => ({
  async generateText(params: TextGenerationParams): Promise<Result<TextProviderResult, AppError>> {
    return executor.execute(async (client) => {
      const response = await client.models.generateContent({
        model,
        contents: params.prompt,
        config: {
          ...(params.systemPrompt !== undefined ? { systemInstruction: params.systemPrompt } : {}),
          maxOutputTokens: params.maxTokens ?? 256,
          temperature: params.temperature ?? 0.2,
        },
      });

      const rawText = response.text;
      if (typeof rawText !== 'string' || rawText.trim() === '') {
        return err(unavailable('Google GenAI returned empty text response'));
      }

      const inputTokens = response.usageMetadata?.promptTokenCount ?? 0;
      const outputTokens = response.usageMetadata?.candidatesTokenCount ?? 0;

      return ok({
        text: rawText.trim(),
        inputTokens,
        outputTokens,
        model: response.modelVersion || model,
      });
    });
  },
});
