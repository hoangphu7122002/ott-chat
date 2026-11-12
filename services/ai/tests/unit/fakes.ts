import { ok, type AppError, type Result } from '@ott/kernel';
import type {
  AiFeature,
  AiProvider,
  EmbeddingPort,
  ModerationPort,
  ModerationVerdict,
  TextGenerateResponse,
  TextModelPort,
  TranscriptionPort,
} from '@ai/contract/api/ai.js';
import type { ConsentRecord } from '@ai/domain/index.js';
import type {
  ConsentStore,
  EmbeddingProviderPort,
  EmbeddingProviderResult,
  FeatureFlagReader,
  ModerationProviderPort,
  ModerationProviderResult,
  ReservedLedger,
  ResultCacheStore,
  TextGenerationParams,
  TextProviderPort,
  TextProviderResult,
  TranscriptionProviderPort,
  TranscriptionProviderResult,
  UsageReservation,
  UsageStore,
} from '@ai/application/ports.js';

export class FakeFeatureFlagReader implements FeatureFlagReader {
  private enabled = true;
  private readonly featureOverrides = new Map<AiFeature, boolean>();

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  setFeature(feature: AiFeature, enabled: boolean): void {
    this.featureOverrides.set(feature, enabled);
  }

  async isFeatureEnabled(feature: AiFeature): Promise<boolean> {
    const override = this.featureOverrides.get(feature);
    if (override !== undefined) return override;
    return this.enabled;
  }
}

export class FakeConsentStore implements ConsentStore {
  private readonly records = new Map<string, ConsentRecord>();

  private key(userId: string, feature: AiFeature, provider: AiProvider): string {
    return `${userId}:${feature}:${provider}`;
  }

  async findConsent(
    userId: string,
    feature: AiFeature,
    provider: AiProvider,
  ): Promise<Result<ConsentRecord | undefined, AppError>> {
    return ok(this.records.get(this.key(userId, feature, provider)));
  }

  async recordConsent(record: ConsentRecord): Promise<Result<void, AppError>> {
    this.records.set(this.key(record.userId, record.feature, record.provider), record);
    return ok(undefined);
  }
}

export class FakeUsageStore implements UsageStore {
  readonly reservations: UsageReservation[] = [];
  readonly settlements: {
    id: string;
    actualCostMicroUsd: number;
    inputTokens?: number | undefined;
    outputTokens?: number | undefined;
    latencyMs?: number | undefined;
  }[] = [];
  readonly cancellations: { id: string; reason?: string | undefined }[] = [];

  private reserveResult?: Result<ReservedLedger, AppError>;

  setReserveResult(res: Result<ReservedLedger, AppError>): void {
    this.reserveResult = res;
  }

  async reserveUsage(reservation: UsageReservation): Promise<Result<ReservedLedger, AppError>> {
    this.reservations.push(reservation);
    if (this.reserveResult) return this.reserveResult;
    return ok({
      id: reservation.id,
      status: 'reserved',
      reservedCostMicroUsd: reservation.reservedCostMicroUsd,
    });
  }

  async settleUsage(
    id: string,
    actualCostMicroUsd: number,
    inputTokens?: number,
    outputTokens?: number,
    latencyMs?: number,
  ): Promise<Result<void, AppError>> {
    this.settlements.push({ id, actualCostMicroUsd, inputTokens, outputTokens, latencyMs });
    return ok(undefined);
  }

  async cancelUsage(id: string, reason?: string): Promise<Result<void, AppError>> {
    this.cancellations.push({ id, reason });
    return ok(undefined);
  }
}

export class FakeResultCacheStore implements ResultCacheStore {
  private readonly store = new Map<string, string>();
  readonly getCalls: string[] = [];
  readonly setCalls: { key: string; value: string; ttlSeconds: number }[] = [];

  async get(key: string): Promise<Result<string | undefined, AppError>> {
    this.getCalls.push(key);
    return ok(this.store.get(key));
  }

  async set(
    key: string,
    _feature: AiFeature,
    _provider: AiProvider,
    _model: string,
    resultJson: string,
    ttlSeconds: number,
  ): Promise<Result<void, AppError>> {
    this.setCalls.push({ key, value: resultJson, ttlSeconds });
    this.store.set(key, resultJson);
    return ok(undefined);
  }
}

export class FakeModerationProvider implements ModerationProviderPort {
  readonly calls: string[] = [];
  private result: Result<ModerationProviderResult, AppError> = ok({
    flagged: false,
    categories: [],
    categoryScores: {},
    model: 'omni-moderation-latest',
  });

  setResult(res: Result<ModerationProviderResult, AppError>): void {
    this.result = res;
  }

  async moderate(text: string): Promise<Result<ModerationProviderResult, AppError>> {
    this.calls.push(text);
    return this.result;
  }
}

export class FakeTextProvider implements TextProviderPort {
  readonly calls: TextGenerationParams[] = [];
  private result: Result<TextProviderResult, AppError> = ok({
    text: 'generated text response',
    inputTokens: 10,
    outputTokens: 20,
    model: 'gpt-4o-mini',
  });

  setResult(res: Result<TextProviderResult, AppError>): void {
    this.result = res;
  }

  async generateText(params: TextGenerationParams): Promise<Result<TextProviderResult, AppError>> {
    this.calls.push(params);
    return this.result;
  }
}

export class FakeEmbeddingProvider implements EmbeddingProviderPort {
  readonly calls: (readonly string[])[] = [];
  private result: Result<EmbeddingProviderResult, AppError> = ok({
    embeddings: [[0.1, 0.2, 0.3]],
    totalTokens: 15,
    model: 'text-embedding-3-small',
  });

  setResult(res: Result<EmbeddingProviderResult, AppError>): void {
    this.result = res;
  }

  async generateEmbeddings(texts: readonly string[]): Promise<Result<EmbeddingProviderResult, AppError>> {
    this.calls.push(texts);
    return this.result;
  }
}

export class FakeTranscriptionProvider implements TranscriptionProviderPort {
  readonly calls: string[] = [];
  private result: Result<TranscriptionProviderResult, AppError> = ok({
    text: 'mock transcription text',
    model: 'whisper-1',
  });

  setResult(res: Result<TranscriptionProviderResult, AppError>): void {
    this.result = res;
  }

  async transcribe(audioUrl: string): Promise<Result<TranscriptionProviderResult, AppError>> {
    this.calls.push(audioUrl);
    return this.result;
  }
}

export class FakeModerationPort implements ModerationPort {
  readonly calls: { content: string; callerUserId: string; idempotencyKey: string }[] = [];
  private verdict: ModerationVerdict = { flagged: false, categories: [] };

  setVerdict(verdict: ModerationVerdict): void {
    this.verdict = verdict;
  }

  async checkContent(
    content: string,
    callerUserId: string,
    idempotencyKey: string,
  ): Promise<Result<ModerationVerdict, AppError>> {
    this.calls.push({ content, callerUserId, idempotencyKey });
    return ok(this.verdict);
  }
}

export class FakeTextModelPort implements TextModelPort {
  readonly calls: {
    feature: string;
    prompt: string;
    callerUserId: string;
    idempotencyKey: string;
    options?: { systemPrompt?: string; maxTokens?: number; temperature?: number } | undefined;
  }[] = [];
  private response: TextGenerateResponse = {
    text: 'mock generated text',
    inputTokens: 10,
    outputTokens: 20,
    provider: 'openai',
    model: 'gpt-4o-mini',
    cached: false,
  };

  setResponse(response: TextGenerateResponse | string): void {
    if (typeof response === 'string') {
      this.response = {
        text: response,
        inputTokens: 10,
        outputTokens: 20,
        provider: 'openai',
        model: 'gpt-4o-mini',
        cached: false,
      };
    } else {
      this.response = response;
    }
  }

  async generate(
    feature: 'smart_reply' | 'summarize' | 'translate',
    prompt: string,
    callerUserId: string,
    idempotencyKey: string,
    options?: { systemPrompt?: string; maxTokens?: number; temperature?: number },
  ): Promise<Result<TextGenerateResponse, AppError>> {
    this.calls.push({ feature, prompt, callerUserId, idempotencyKey, options });
    return ok(this.response);
  }
}

export class FakeEmbeddingPort implements EmbeddingPort {
  readonly calls: { text: string; callerUserId: string; idempotencyKey: string }[] = [];
  private vector: readonly number[] = [0.1, 0.2, 0.3];

  setVector(vector: readonly number[]): void {
    this.vector = vector;
  }

  async embed(
    text: string,
    callerUserId: string,
    idempotencyKey: string,
  ): Promise<Result<readonly number[], AppError>> {
    this.calls.push({ text, callerUserId, idempotencyKey });
    return ok(this.vector);
  }
}

export class FakeTranscriptionPort implements TranscriptionPort {
  readonly calls: { audioUrl: string; callerUserId: string; idempotencyKey: string }[] = [];
  private transcript = 'mock transcription';

  setTranscript(transcript: string): void {
    this.transcript = transcript;
  }

  async transcribe(
    audioUrl: string,
    callerUserId: string,
    idempotencyKey: string,
  ): Promise<Result<string, AppError>> {
    this.calls.push({ audioUrl, callerUserId, idempotencyKey });
    return ok(this.transcript);
  }
}
