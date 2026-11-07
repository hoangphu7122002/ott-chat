import { describe, expect, it, vi } from 'vitest';
import type { SSMClient } from '@aws-sdk/client-ssm';
import { createFeatureFlagReader } from '@ai/adapters/outbound/ssm/feature-flag-reader.js';

describe('createFeatureFlagReader', () => {
  it('enables feature when parameter is missing (ParameterNotFound)', async () => {
    const mockClient: Pick<SSMClient, 'send'> = {
      send: vi.fn().mockRejectedValue({ name: 'ParameterNotFound' }),
    };

    const reader = createFeatureFlagReader({
      env: 'dev',
      client: mockClient,
      ttlMs: 50,
    });

    const enabled = await reader.isFeatureEnabled('moderation');
    expect(enabled).toBe(true);
  });

  it('disables feature when global kill switch is true', async () => {
    const mockClient: Pick<SSMClient, 'send'> = {
      send: vi.fn().mockResolvedValue({ Parameter: { Value: 'true' } }),
    };

    const reader = createFeatureFlagReader({
      env: 'dev',
      client: mockClient,
      ttlMs: 50,
    });

    const enabled = await reader.isFeatureEnabled('moderation');
    expect(enabled).toBe(false);
  });

  it('fails closed when SSM returns error other than ParameterNotFound', async () => {
    const mockClient: Pick<SSMClient, 'send'> = {
      send: vi.fn().mockRejectedValue(new Error('AccessDeniedException')),
    };

    const reader = createFeatureFlagReader({
      env: 'dev',
      client: mockClient,
      ttlMs: 50,
    });

    const enabled = await reader.isFeatureEnabled('moderation');
    expect(enabled).toBe(false); // Fail closed
  });

  it('caches kill switch status within TTL and refreshes after TTL', async () => {
    let callCount = 0;
    const mockClient: Pick<SSMClient, 'send'> = {
      send: vi.fn().mockImplementation(() => {
        callCount++;
        return Promise.reject({ name: 'ParameterNotFound' });
      }),
    };

    let currentTime = 1000;
    const clock = { now: () => new Date(currentTime) };

    const reader = createFeatureFlagReader({
      env: 'dev',
      client: mockClient,
      clock,
      ttlMs: 1000,
    });

    await reader.isFeatureEnabled('smart_reply');
    expect(callCount).toBe(2); // global kill switch + feature kill switch

    // Within TTL -> cached
    currentTime += 500;
    await reader.isFeatureEnabled('smart_reply');
    expect(callCount).toBe(2);

    // After TTL (1001ms later) -> refreshed
    currentTime += 501;
    await reader.isFeatureEnabled('smart_reply');
    expect(callCount).toBe(4);
  });
});
