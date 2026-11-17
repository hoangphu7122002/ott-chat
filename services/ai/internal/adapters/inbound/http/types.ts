import type { Clock } from '@ott/kernel';
import type { HttpHandler, ServiceTokenConfig, VerifyAccessToken } from '@ott/platform/http';
import type { AiProvider } from '@ai/contract/api/ai.js';
import type { ModelSelection } from '@ai/domain/index.js';
import type {
  ConsentStore,
  EmbeddingProviderPort,
  FeatureFlagReader,
  ModerationProviderPort,
  ResultCacheStore,
  TextProviderPort,
  TranscriptionProviderPort,
  UsageStore,
} from '@ai/application/ports.js';

export interface AiDeps {
  readonly featureFlags: FeatureFlagReader;
  readonly consentStore: ConsentStore;
  readonly usageStore: UsageStore;
  readonly resultCache: ResultCacheStore;
  readonly moderationProvider: ModerationProviderPort;
  readonly textProvider: TextProviderPort;
  readonly embeddingProvider: EmbeddingProviderPort;
  readonly transcriptionProvider: TranscriptionProviderPort;
  readonly provider?: AiProvider | undefined;
  readonly models?: ModelSelection | undefined;
  readonly clock: Clock;
  readonly newId: () => string;
  readonly verifyAccessToken: VerifyAccessToken;
  readonly serviceToken?: ServiceTokenConfig | undefined;
}

export type AiHandler = HttpHandler<AiDeps>;
