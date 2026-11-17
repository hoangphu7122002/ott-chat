import { randomUUID } from 'node:crypto';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { systemClock } from '@ott/kernel';
import { verifyAccessToken } from '@ott/platform';
import { readServiceTokenConfig } from '@ott/platform/http';
import { db } from '@ott/platform/postgres';
import { ssmAiApiKeyParam, type AiProvider } from '@ai/contract/api/ai.js';
import {
  createGoogleEmbeddingAdapter,
  createGoogleGenAiExecutor,
  createGoogleModerationAdapter,
  createGoogleTextAdapter,
} from '@ai/adapters/outbound/google/index.js';
import {
  createDeferredTranscriptionAdapter,
  createEmbeddingAdapter,
  createHttpExecutor,
  createModerationAdapter,
  createTextAdapter,
} from '@ai/adapters/outbound/openai/index.js';
import { createFeatureFlagReader } from '@ai/adapters/outbound/ssm/index.js';
import {
  createConsentRepository,
  createResultCacheRepository,
  createUsageRepository,
} from '@ai/adapters/outbound/store/index.js';
import { resolveModelSelection } from '@ai/domain/index.js';
import { createHandler } from './main.js';

/**
 * Deployed Lambda entrypoint for the AI service (AGENTS rule 8).
 * Initialises DB repositories, SSM client, and the active AI provider adapters
 * once at module load time, outside the request handler.
 */
const env = process.env['OTT_ENV'] ?? 'dev';
const activeProvider: AiProvider = process.env['AI_PROVIDER'] === 'google' ? 'google' : 'openai';
const envApiKey =
  (activeProvider === 'google' ? process.env['GEMINI_API_KEY'] : process.env['OPENAI_API_KEY'])?.trim() ?? '';
const serviceToken = readServiceTokenConfig(process.env);

// Models come from configuration (Terraform sets AI_*_MODEL), each a catalog key;
// unset keeps the provider's default. A model the catalog cannot price fails the
// cold start on purpose: the Errors alarm fires and deploy-service.sh rolls the
// alias back, rather than the function running with no cost guardrail.
const resolvedModels = resolveModelSelection(activeProvider, {
  text: process.env['AI_TEXT_MODEL'],
  moderation: process.env['AI_MODERATION_MODEL'],
  embedding: process.env['AI_EMBEDDING_MODEL'],
});
if (!resolvedModels.ok) {
  throw new Error(`ai: invalid model configuration — ${resolvedModels.error}`);
}
const models = resolvedModels.value;

const ssmClient = new SSMClient({});

let cachedApiKey: string | undefined = envApiKey !== '' ? envApiKey : undefined;
let inflightApiKey: Promise<string> | undefined;

function getProviderApiKey(): Promise<string> {
  if (cachedApiKey !== undefined) {
    return Promise.resolve(cachedApiKey);
  }
  if (inflightApiKey === undefined) {
    inflightApiKey = ssmClient
      .send(new GetParameterCommand({ Name: ssmAiApiKeyParam(env, activeProvider), WithDecryption: true }))
      .then((res) => {
        const value = res.Parameter?.Value?.trim() ?? '';
        if (value !== '') {
          cachedApiKey = value;
        }
        return value;
      })
      .catch(() => '')
      .finally(() => {
        inflightApiKey = undefined;
      });
  }
  return inflightApiKey;
}

function createProviderAdapters(provider: AiProvider) {
  if (provider === 'google') {
    const executor = createGoogleGenAiExecutor({ apiKey: getProviderApiKey });
    return {
      moderationProvider: createGoogleModerationAdapter(executor, models.moderation.id),
      textProvider: createGoogleTextAdapter(
        executor,
        models.text.id,
        models.text.thinkingHeadroomTokens ?? 0,
      ),
      embeddingProvider: createGoogleEmbeddingAdapter(executor, models.embedding.id),
    };
  }
  const executor = createHttpExecutor({ apiKey: getProviderApiKey });
  return {
    moderationProvider: createModerationAdapter(executor, models.moderation.id),
    textProvider: createTextAdapter(executor, models.text.id),
    embeddingProvider: createEmbeddingAdapter(executor, models.embedding.id),
  };
}

export const handler = createHandler({
  featureFlags: createFeatureFlagReader({ env, client: ssmClient, clock: systemClock }),
  consentStore: createConsentRepository(db),
  usageStore: createUsageRepository(db, systemClock),
  resultCache: createResultCacheRepository(db, systemClock),
  ...createProviderAdapters(activeProvider),
  transcriptionProvider: createDeferredTranscriptionAdapter(),
  provider: activeProvider,
  models,
  clock: systemClock,
  newId: randomUUID,
  verifyAccessToken,
  serviceToken,
});
