import { GetParameterCommand, type SSMClient } from '@aws-sdk/client-ssm';
import { ssmAiGlobalKillSwitchParam, ssmAiKillSwitchParam, type AiFeature } from '@ai/contract/api/ai.js';
import type { FeatureFlagReader } from '@ai/application/ports.js';

export interface FeatureFlagReaderConfig {
  readonly env: string;
  readonly client: Pick<SSMClient, 'send'>;
  readonly clock?: { now(): Date };
  readonly ttlMs?: number;
}

interface CacheEntry {
  readonly value: boolean;
  readonly expiresAt: number;
}

const DEFAULT_TTL_MS = 30_000; // 30 seconds

export const createFeatureFlagReader = (config: FeatureFlagReaderConfig): FeatureFlagReader => {
  const env = config.env;
  const client = config.client;
  const clock = config.clock ?? { now: () => new Date() };
  const ttlMs = config.ttlMs ?? DEFAULT_TTL_MS;
  const cache = new Map<string, CacheEntry>();

  async function readKillSwitch(paramName: string): Promise<boolean> {
    try {
      const response = await client.send(new GetParameterCommand({ Name: paramName }));
      const val = response.Parameter?.Value?.trim().toLowerCase();
      // 'true', '1', 'on' means kill switch is ACTIVE
      return val === 'true' || val === '1' || val === 'on';
    } catch (err: unknown) {
      // If parameter not found (ParameterNotFound), kill switch is NOT active (default: allowed)
      if (typeof err === 'object' && err !== null && 'name' in err && err.name === 'ParameterNotFound') {
        return false;
      }
      // Other SSM errors (e.g. AccessDenied, Network): rethrow to trigger fail-closed
      throw err;
    }
  }

  return {
    async isFeatureEnabled(feature: AiFeature): Promise<boolean> {
      const now = clock.now().getTime();
      const cacheKey = `${env}:${feature}`;

      const cached = cache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        return cached.value;
      }

      try {
        // 1. Check global kill switch first
        const globalParam = ssmAiGlobalKillSwitchParam(env);
        const globalKilled = await readKillSwitch(globalParam);
        if (globalKilled) {
          cache.set(cacheKey, { value: false, expiresAt: now + ttlMs });
          return false;
        }

        // 2. Check per-feature kill switch
        const featureParam = ssmAiKillSwitchParam(env, feature);
        const featureKilled = await readKillSwitch(featureParam);
        const enabled = !featureKilled;

        cache.set(cacheKey, { value: enabled, expiresAt: now + ttlMs });
        return enabled;
      } catch {
        // Fail-closed: if SSM check fails, return false to prevent runaway spend
        return false;
      }
    },
  };
};
