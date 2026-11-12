/**
 * Which service implementation the app uses (ADR-007 §4). A flag here is a
 * development switch, never a product feature — a feature that ships behind a
 * flag is a decision someone has to remember to finish.
 *
 * `USE_MOCK_*` exists so a frontend ticket can be built and merged while the
 * service it calls is still in flight, which is what lets the web tickets run in
 * the same Servant wave as the backend ones instead of after it.
 *
 * ⚠️ A mock proves the mock. It never appears in a test that claims to exercise
 * the system — those run against `make dev`.
 */
export interface FeatureFlags {
  readonly USE_MOCK_IDENTITY: boolean;
  readonly USE_MOCK_CHAT: boolean;
  readonly USE_MOCK_ANALYTICS: boolean;
  readonly USE_MOCK_AI: boolean;
}

const asFlag = (value: unknown): boolean => value === 'true' || value === true;

export function readFeatureFlags(env: Record<string, unknown>): FeatureFlags {
  return {
    USE_MOCK_IDENTITY: asFlag(env.VITE_USE_MOCK_IDENTITY),
    USE_MOCK_CHAT: asFlag(env.VITE_USE_MOCK_CHAT),
    USE_MOCK_ANALYTICS: asFlag(env.VITE_USE_MOCK_ANALYTICS),
    USE_MOCK_AI: asFlag(env.VITE_USE_MOCK_AI),
  };
}

let cached: FeatureFlags | undefined;

export function getFeatureFlags(): FeatureFlags {
  cached ??= readFeatureFlags(import.meta.env);
  return cached;
}
