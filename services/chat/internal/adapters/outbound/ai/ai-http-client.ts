import { appError, err, ErrorCode, ok, unavailable, type AppError, type Result } from '@ott/kernel';
import { SERVICE_TOKEN_HEADER } from '@ott/platform/http';
import type { TextGenerateRequest, TextGenerateResponse } from '@ai/contract/api/ai.js';
import type { AiTextGenerateOptions, AiTextGenerateResult, AiTextPort } from '@chat/application/ports.js';

const REQUEST_TIMEOUT_MS = 20_000;

const KNOWN_ERROR_CODES = new Set<string>(Object.values(ErrorCode));

interface ErrorEnvelope {
  readonly error?: {
    readonly code?: string;
    readonly message?: string;
    readonly detail?: Record<string, string | number | boolean>;
  };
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
      feature: 'summarize' | 'translate',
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
        const data = (await response.json()) as TextGenerateResponse;
        return ok({
          text: data.text,
          cached: data.cached,
          model: data.model,
        });
      }

      let parsedError: ErrorEnvelope | undefined;
      try {
        parsedError = (await response.json()) as ErrorEnvelope;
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

      const rawCode = bodyErr?.code;
      if (rawCode && KNOWN_ERROR_CODES.has(rawCode) && rawCode !== ErrorCode.Internal) {
        return err(appError(rawCode as ErrorCode, msg, bodyErr?.detail));
      }

      return err(unavailable('AI service is temporarily unavailable'));
    },
  };
};
