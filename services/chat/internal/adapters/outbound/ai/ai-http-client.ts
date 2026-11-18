import { z } from 'zod';
import { appError, err, ErrorCode, ok, unavailable, type AppError, type Result } from '@ott/kernel';
import { SERVICE_TOKEN_HEADER } from '@ott/platform/http';
import { AI_PROVIDERS, type TextGenerateRequest, type TextGenerateResponse } from '@ai/contract/api/ai.js';
import type { AiTextGenerateOptions, AiTextGenerateResult, AiTextPort } from '@chat/application/ports.js';

const REQUEST_TIMEOUT_MS = 18_000;

const textGenerateResponseSchema: z.ZodType<TextGenerateResponse> = z.object({
  text: z.string(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  provider: z.enum(AI_PROVIDERS),
  model: z.string(),
  cached: z.boolean(),
});

const errorDetailValueSchema = z.union([z.string(), z.number(), z.boolean()]);

const errorEnvelopeSchema = z.object({
  error: z
    .object({
      code: z.string().optional(),
      message: z.string().optional(),
      detail: z.record(z.string(), errorDetailValueSchema).optional(),
    })
    .optional(),
});

type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;

function toKnownErrorCode(rawCode: string | undefined): ErrorCode | undefined {
  if (rawCode === undefined) return undefined;
  return Object.values(ErrorCode).find((code) => code === rawCode);
}

/**
 * HTTP client adapter calling services/ai `/api/v1/ai/generate` via CloudFront (D-98, D-143).
 * Sends x-ott-service-token (D-115) and preserves structured rate-limit / unavailability errors.
 */
export const createAiHttpClient = (deps: {
  readonly baseUrl: string;
  readonly serviceToken: string;
  readonly fetchImpl?: typeof fetch;
}): AiTextPort => {
  const baseUrl = deps.baseUrl.replace(/\/+$/, '');
  const fetchImpl = deps.fetchImpl ?? fetch;

  return {
    async generate(
      feature: 'smart_reply' | 'summarize' | 'translate',
      prompt: string,
      callerUserId: string,
      idempotencyKey: string,
      options?: AiTextGenerateOptions,
    ): Promise<Result<AiTextGenerateResult, AppError>> {
      const payload: TextGenerateRequest = {
        feature,
        prompt,
        callerUserId,
        idempotencyKey,
        ...(options?.systemPrompt !== undefined ? { systemPrompt: options.systemPrompt } : {}),
        ...(options?.maxTokens !== undefined ? { maxTokens: options.maxTokens } : {}),
        ...(options?.temperature !== undefined ? { temperature: options.temperature } : {}),
      };

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}/api/v1/ai/generate`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            [SERVICE_TOKEN_HEADER]: deps.serviceToken,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      } catch {
        clearTimeout(timer);
        return err(unavailable('AI service is temporarily unavailable'));
      }
      clearTimeout(timer);

      if (response.ok) {
        let raw: unknown;
        try {
          raw = await response.json();
        } catch {
          return err(unavailable('AI service returned invalid JSON'));
        }
        const parsed = textGenerateResponseSchema.safeParse(raw);
        if (!parsed.success) {
          return err(unavailable('AI service returned malformed response'));
        }
        return ok({
          text: parsed.data.text,
          cached: parsed.data.cached,
          model: parsed.data.model,
        });
      }

      let parsedError: ErrorEnvelope | undefined;
      try {
        const rawError: unknown = await response.json();
        const parsed = errorEnvelopeSchema.safeParse(rawError);
        parsedError = parsed.success ? parsed.data : undefined;
      } catch {
        parsedError = undefined;
      }

      const bodyErr = parsedError?.error;
      const msg = bodyErr?.message ?? `AI service responded ${response.status}`;

      if (response.status === 429) {
        return err(appError(ErrorCode.RateLimited, msg, bodyErr?.detail));
      }
      if (response.status === 503) {
        return err(unavailable(msg));
      }

      const knownCode = toKnownErrorCode(bodyErr?.code);
      if (knownCode !== undefined && knownCode !== ErrorCode.Internal) {
        return err(appError(knownCode, msg, bodyErr?.detail));
      }

      return err(unavailable('AI service is temporarily unavailable'));
    },
  };
};
