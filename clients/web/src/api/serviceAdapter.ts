import { getFeatureFlags } from '@web/configs/feature-flags.config';
import type { FeatureFlags } from '@web/configs/feature-flags.config';

/**
 * Picks a mock or the real implementation of a service, by flag (ADR-007 §4).
 *
 * This exists for one reason: a frontend ticket can be built and merged while the
 * service it calls is still being written, so the web tickets run in the same
 * Servant wave as the backend ones instead of queueing behind them.
 *
 * ⚠️ The one rule that keeps it honest: **both implementations satisfy the same
 * `T`, and `T` is built from the owning service's `contract/api` types.** A mock
 * shaped by hand is a second definition of the contract, free to drift from the
 * first — and a frontend that works against a drifted mock fails the moment it
 * meets the real thing. Typed against the contract, a server-side shape change
 * fails the mock at compile time instead.
 */
export function createServiceAdapter<T>(
  implementations: { mock: () => T; real: () => T },
  options: { featureFlagKey: keyof FeatureFlags },
): T {
  const useMock = getFeatureFlags()[options.featureFlagKey];
  return useMock ? implementations.mock() : implementations.real();
}
