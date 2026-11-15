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

const DEFAULT_TIMEOUT_MS = 7_000; // 7s
const DEFAULT_MAX_RETRIES = 1; // 2 total attempts (worst-case 7s + 1s + 7s = 15s)
const DEFAULT_MAX_RETRY_WAIT_MS = 1_000; // Cap backoff so Lambda stays within 20s timeout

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

          const message = isTimeoutError(error)
            ? `AI provider call timed out after ${timeoutMs}ms`
            : `Network error connecting to AI provider: ${error instanceof Error ? error.message : 'Unknown'}`;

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
