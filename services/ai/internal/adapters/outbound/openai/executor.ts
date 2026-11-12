import {
  appError,
  ErrorCode,
  invalid,
  rateLimited,
  unavailable,
  type AppError,
  type Result,
  err,
} from '@ott/kernel';
import { classifyProviderError, ProviderErrorClassification } from '@ai/domain/index.js';
import { createRedactor } from './redact.js';

export interface HttpExecutorConfig {
  readonly apiKey: string | (() => Promise<string>);
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly maxRetryWaitMs?: number;
}

export interface RequestOptions<T> {
  readonly endpoint: string;
  readonly body: unknown;
  readonly parse: (raw: unknown) => Result<T, AppError>;
  readonly idempotencyKey?: string;
}

export interface HttpExecutor {
  post<T>(options: RequestOptions<T>): Promise<Result<T, AppError>>;
}

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_TIMEOUT_MS = 7_000; // 7s
const DEFAULT_MAX_RETRIES = 1; // 2 total attempts (worst-case 7s + 1s + 7s = 15s)
const DEFAULT_MAX_RETRY_WAIT_MS = 1_000; // Cap backoff so Lambda stays within 20s timeout

export const createHttpExecutor = (config: HttpExecutorConfig): HttpExecutor => {
  const apiKeySource = config.apiKey;
  const baseUrl = config.baseUrl ?? DEFAULT_BASE_URL;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = config.maxRetries ?? DEFAULT_MAX_RETRIES;
  const maxRetryWaitMs = config.maxRetryWaitMs ?? DEFAULT_MAX_RETRY_WAIT_MS;
  const staticRedactor =
    typeof apiKeySource === 'string' && apiKeySource ? createRedactor([apiKeySource]) : null;

  function calculateBackoffMs(attempt: number, retryAfterSec?: number): number {
    if (retryAfterSec !== undefined) {
      const waitMs = retryAfterSec * 1000;
      return Math.min(waitMs, maxRetryWaitMs);
    }
    // Exponential backoff with jitter: min(200ms * 2^(attempt-1) + jitter, maxRetryWaitMs)
    const base = 200 * Math.pow(2, attempt - 1);
    const jitter = Math.random() * 100;
    return Math.min(base + jitter, maxRetryWaitMs);
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function toAppError(
    classified: ReturnType<typeof classifyProviderError>,
    redactor: (text: string) => string,
    errorBodyText?: string,
  ): AppError {
    const combined = errorBodyText ? `${classified.message}: ${errorBodyText}` : classified.message;
    const cleanMessage = redactor(combined);

    switch (classified.classification) {
      case ProviderErrorClassification.RateLimited:
        return rateLimited(cleanMessage, classified.retryAfterSec);
      case ProviderErrorClassification.QuotaExceeded:
      case ProviderErrorClassification.ServerUnavailable:
      case ProviderErrorClassification.Timeout:
      case ProviderErrorClassification.AuthenticationFailed:
        return unavailable(cleanMessage);
      case ProviderErrorClassification.InvalidRequest:
        return invalid(cleanMessage);
      default:
        return appError(ErrorCode.Internal, cleanMessage);
    }
  }

  return {
    async post<T>(options: RequestOptions<T>): Promise<Result<T, AppError>> {
      const apiKey = (typeof apiKeySource === 'function' ? await apiKeySource() : apiKeySource).trim();
      if (apiKey === '') {
        return err(unavailable('AI provider is not configured'));
      }
      const redactor = staticRedactor ?? createRedactor([apiKey]);
      const url = `${baseUrl}${options.endpoint}`;
      let attempts = 0;

      while (attempts <= maxRetries) {
        attempts++;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          };
          if (options.idempotencyKey) {
            headers['Idempotency-Key'] = options.idempotencyKey;
          }

          const response = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify(options.body),
            signal: controller.signal,
          });

          clearTimeout(timer);

          if (response.ok) {
            let raw: unknown;
            try {
              raw = await response.json();
            } catch {
              return err(unavailable('AI provider returned invalid JSON response'));
            }
            return options.parse(raw);
          }

          const errorBodyText = await response.text();
          const retryAfterHeader = response.headers.get('retry-after') ?? undefined;
          const classified = classifyProviderError(response.status, errorBodyText, retryAfterHeader);

          // Check if retryable and we have attempts left
          if (classified.isRetryable && attempts <= maxRetries) {
            const waitMs = calculateBackoffMs(attempts, classified.retryAfterSec);
            await sleep(waitMs);
            continue;
          }

          // Map to domain AppError with redacted message
          return err(toAppError(classified, redactor, errorBodyText));
        } catch (e: unknown) {
          clearTimeout(timer);
          const isAbort = e instanceof Error && (e.name === 'AbortError' || controller.signal.aborted);
          const message = isAbort
            ? `AI provider call timed out after ${timeoutMs}ms`
            : `Network error connecting to AI provider: ${e instanceof Error ? e.message : 'Unknown'}`;

          if (attempts <= maxRetries) {
            const waitMs = calculateBackoffMs(attempts, undefined);
            await sleep(waitMs);
            continue;
          }

          return err(unavailable(redactor(message)));
        }
      }

      return err(unavailable('AI provider call exceeded retry attempts'));
    },
  };
};
