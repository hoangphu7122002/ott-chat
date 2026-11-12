import { randomUUID } from 'node:crypto';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { systemClock } from '@ott/kernel';
import { verifyAccessToken } from '@ott/platform';
import { readServiceTokenConfig } from '@ott/platform/http';
import { db } from '@ott/platform/postgres';
import { ssmAiApiKeyParam } from '@ai/contract/api/ai.js';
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
import { createHandler } from './main.js';

/**
 * Deployed Lambda entrypoint for the AI service (AGENTS rule 8).
 * Initialises DB repositories, SSM client, and OpenAI HTTP executor once at
 * module load time, outside the request handler.
 */
const env = process.env['OTT_ENV'] ?? 'dev';
const envApiKey = process.env['OPENAI_API_KEY']?.trim() ?? '';
const serviceToken = readServiceTokenConfig(process.env);

const ssmClient = new SSMClient({});

let cachedApiKey: string | undefined = envApiKey !== '' ? envApiKey : undefined;
let inflightApiKey: Promise<string> | undefined;

function getOpenAiApiKey(): Promise<string> {
  if (cachedApiKey !== undefined) {
    return Promise.resolve(cachedApiKey);
  }
  if (inflightApiKey === undefined) {
    inflightApiKey = ssmClient
      .send(new GetParameterCommand({ Name: ssmAiApiKeyParam(env, 'openai'), WithDecryption: true }))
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

const executor = createHttpExecutor({ apiKey: getOpenAiApiKey });

export const handler = createHandler({
  featureFlags: createFeatureFlagReader({ env, client: ssmClient, clock: systemClock }),
  consentStore: createConsentRepository(db),
  usageStore: createUsageRepository(db, systemClock),
  resultCache: createResultCacheRepository(db, systemClock),
  moderationProvider: createModerationAdapter(executor),
  textProvider: createTextAdapter(executor),
  embeddingProvider: createEmbeddingAdapter(executor),
  transcriptionProvider: createDeferredTranscriptionAdapter(),
  clock: systemClock,
  newId: randomUUID,
  verifyAccessToken,
  serviceToken,
});
