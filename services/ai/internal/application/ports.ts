import type { AppError, Result } from '@ott/kernel';
import type { AiFeature, AiProvider, ModerationCategoryScores } from '@ai/contract/api/ai.js';
import type { ConsentRecord, LedgerStatus } from '@ai/domain/index.js';

export interface FeatureFlagReader {
  isFeatureEnabled(feature: AiFeature): Promise<boolean>;
}

export interface UsageReservation {
  readonly id: string;
  readonly callerService: string;
  readonly callerUserId: string;
  readonly feature: AiFeature;
  readonly provider: AiProvider;
  readonly model: string;
  readonly reservedCostMicroUsd: number;
  readonly idempotencyKey: string;
  readonly expiresAt: Date;
}

export interface ReservedLedger {
  readonly id: string;
  readonly status: LedgerStatus;
  readonly reservedCostMicroUsd: number;
  readonly wasAlreadySettled?: boolean;
}

export interface UsageStore {
  /**
   * Atomically checks caps (user daily, global daily, global monthly)
   * and inserts an initial 'reserved' ledger entry if within limits.
   * Also reaps any expired uncommitted reservations for this user/scope.
   */
  reserveUsage(reservation: UsageReservation): Promise<Result<ReservedLedger, AppError>>;

  /**
   * Settles the reservation with actual token usage and actual cost.
   * Adjusts daily rollup by (settledCost - reservedCost).
   */
  settleUsage(
    id: string,
    actualCostMicroUsd: number,
    inputTokens?: number,
    outputTokens?: number,
    latencyMs?: number,
  ): Promise<Result<void, AppError>>;

  /**
   * Cancels the reservation and restores reserved quota on daily aggregates.
   */
  cancelUsage(id: string, reason?: string): Promise<Result<void, AppError>>;
}

export interface ConsentStore {
  findConsent(
    userId: string,
    feature: AiFeature,
    provider: AiProvider,
  ): Promise<Result<ConsentRecord | undefined, AppError>>;
  recordConsent(record: ConsentRecord): Promise<Result<void, AppError>>;
}

export interface ResultCacheStore {
  get(key: string): Promise<Result<string | undefined, AppError>>;
  set(
    key: string,
    feature: AiFeature,
    provider: AiProvider,
    model: string,
    resultJson: string,
    ttlSeconds: number,
  ): Promise<Result<void, AppError>>;
}

export interface ModerationProviderResult {
  readonly flagged: boolean;
  readonly categories: readonly string[];
  readonly categoryScores: ModerationCategoryScores;
  readonly model: string;
}

export interface ModerationProviderPort {
  moderate(text: string): Promise<Result<ModerationProviderResult, AppError>>;
}

export interface TextGenerationParams {
  readonly prompt: string;
  readonly systemPrompt?: string | undefined;
  readonly maxTokens?: number | undefined;
  readonly temperature?: number | undefined;
}

export interface TextProviderResult {
  readonly text: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly model: string;
}

export interface TextProviderPort {
  generateText(params: TextGenerationParams): Promise<Result<TextProviderResult, AppError>>;
}

export interface EmbeddingProviderResult {
  readonly embeddings: readonly (readonly number[])[];
  readonly totalTokens: number;
  readonly model: string;
}

export interface EmbeddingProviderPort {
  generateEmbeddings(texts: readonly string[]): Promise<Result<EmbeddingProviderResult, AppError>>;
}

export interface TranscriptionProviderResult {
  readonly text: string;
  readonly model: string;
}

export interface TranscriptionProviderPort {
  transcribe(audioUrl: string): Promise<Result<TranscriptionProviderResult, AppError>>;
}
