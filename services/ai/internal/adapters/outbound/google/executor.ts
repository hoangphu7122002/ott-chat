import {
  ApiError,
  GoogleGenAI,
  type EmbedContentParameters,
  type EmbedContentResponse,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from '@google/genai/web';
import {
  appError,
  err,
  ErrorCode,
  invalid,
  rateLimited,
  unavailable,
  type AppError,
  type Result,
} from '@ott/kernel';
import {
  classifyProviderError,
  createRedactor,
  isRecord,
  ProviderErrorClassification,
} from '@ai/domain/index.js';

export interface GoogleGenAiSdkClient {
  readonly models: {
    generateContent(params: GenerateContentParameters): Promise<GenerateContentResponse>;
    embedContent(params: EmbedContentParameters): Promise<EmbedContentResponse>;
  };
}

export interface GoogleExecutorConfig {
  readonly apiKey: string | (() => Promise<string>);
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly maxRetryWaitMs?: number;
  readonly clientFactory?: (apiKey: string, timeoutMs: number) => GoogleGenAiSdkClient;
}

export interface GoogleGenAiExecutor {
  execute<T>(
    operation: (client: GoogleGenAiSdkClient) => Promise<Result<T, AppError>>,
  ): Promise<Result<T, AppError>>;
}

// The SDK sends this as the request's server-side deadline, and Gemini 3.x
// refuses anything under 10s (400 INVALID_ARGUMENT "Minimum allowed deadline
// is 10s") — 7s was rejected on every call. 12s leaves margin over that floor.
export const MIN_GEMINI_DEADLINE_MS = 10_000;

/**
 * Gemma models hosted on Gemini API generate internal thought tokens natively
 * but reject `thinkingConfig.thinkingLevel` with `400 INVALID_ARGUMENT`.
 */
export function supportsGoogleThinkingConfig(model: string): boolean {
  return !model.startsWith('gemma-');
}
const DEFAULT_TIMEOUT_MS = 12_000;
// 2 attempts at most, and only after a fast failure (429/503/network): a call
// that timed out is not retried, so the worst case is ~1s + 1s + 12s = 14s, inside
// chat's 18s client timeout and this Lambda's 20s. Retrying a 12s timeout would
// run to 25s and be cut off by both.
const DEFAULT_MAX_RETRIES = 1;
const DEFAULT_MAX_RETRY_WAIT_MS = 1_000;

function defaultClientFactory(apiKey: string, timeoutMs: number): GoogleGenAiSdkClient {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: timeoutMs,
      // Disable SDK's internal p-retry (defaults to 5 attempts / 60s maxDelay) so bounded retries apply
      retryOptions: { attempts: 1 },
    },
  });
}

function extractHttpStatus(error: unknown): number | undefined {
  if (error instanceof ApiError) {
    return error.status;
  }
  if (isRecord(error) && typeof error['status'] === 'number' && Number.isFinite(error['status'])) {
    return error['status'];
  }
  return undefined;
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return true;
  const lower = error.message.toLowerCase();
  return lower.includes('timed out') || lower.includes('timeout') || lower.includes('aborted');
}

export const createGoogleGenAiExecutor = (config: GoogleExecutorConfig): GoogleGenAiExecutor => {
  const apiKeySource = config.apiKey;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = config.maxRetries ?? DEFAULT_MAX_RETRIES;
  const maxRetryWaitMs = config.maxRetryWaitMs ?? DEFAULT_MAX_RETRY_WAIT_MS;
  const clientFactory = config.clientFactory ?? defaultClientFactory;

  const staticRedactor =
    typeof apiKeySource === 'string' && apiKeySource.trim() !== ''
      ? createRedactor([apiKeySource.trim()])
      : null;

  let cachedClient: { readonly apiKey: string; readonly client: GoogleGenAiSdkClient } | undefined;

  function getClient(apiKey: string): GoogleGenAiSdkClient {
    if (cachedClient !== undefined && cachedClient.apiKey === apiKey) {
      return cachedClient.client;
    }
    const client = clientFactory(apiKey, timeoutMs);
    cachedClient = { apiKey, client };
    return client;
  }

  function calculateBackoffMs(attempt: number, retryAfterSec?: number): number {
    if (retryAfterSec !== undefined) {
      return Math.min(retryAfterSec * 1000, maxRetryWaitMs);
    }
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
    async execute<T>(
      operation: (client: GoogleGenAiSdkClient) => Promise<Result<T, AppError>>,
    ): Promise<Result<T, AppError>> {
      const apiKey = (typeof apiKeySource === 'function' ? await apiKeySource() : apiKeySource).trim();
      if (apiKey === '') {
        return err(unavailable('AI provider is not configured'));
      }

      const redactor = staticRedactor ?? createRedactor([apiKey]);
      const client = getClient(apiKey);
      let attempts = 0;

      while (attempts <= maxRetries) {
        attempts++;
        try {
          return await operation(client);
        } catch (error: unknown) {
          const status = extractHttpStatus(error);
          if (status !== undefined) {
            const bodyText = error instanceof Error ? error.message : String(error);
            const classified = classifyProviderError(status, bodyText);
            if (classified.isRetryable && attempts <= maxRetries) {
              const waitMs = calculateBackoffMs(attempts, classified.retryAfterSec);
              await sleep(waitMs);
              continue;
            }
            return err(toAppError(classified, redactor, bodyText));
          }

          if (isTimeoutError(error)) {
            // Not retried: a second full deadline would outlast the caller.
            return err(unavailable(`AI provider call timed out after ${timeoutMs}ms`));
          }

          const message = `Network error connecting to AI provider: ${error instanceof Error ? error.message : 'Unknown'}`;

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
