import { err, forbidden, ok, unavailable, type AppError, type Result } from '@ott/kernel';
import type { AiFeature, AiProvider } from '@ai/contract/api/ai.js';
import {
  DEFAULT_BUDGET_LIMITS,
  estimateWorstCaseCost,
  isConsentValid,
  requiresUserConsent,
  type ModelSelection,
} from '@ai/domain/index.js';
import type {
  ConsentStore,
  FeatureFlagReader,
  ReservedLedger,
  UsageReservation,
  UsageStore,
} from './ports.js';

export interface FeatureAndConsentCheckParams {
  readonly callerUserId: string;
  readonly feature: AiFeature;
  readonly provider: AiProvider;
}

export interface GuardrailCheckParams extends FeatureAndConsentCheckParams {
  readonly id: string;
  readonly callerService: string;
  readonly model: string;
  readonly promptLengthChars: number;
  readonly maxOutputTokens?: number | undefined;
  readonly idempotencyKey: string;
}

export interface CheckAndReserveDeps {
  readonly featureFlags: FeatureFlagReader;
  readonly consentStore: ConsentStore;
  readonly usageStore: UsageStore;
  readonly clock: { now(): Date };
  /** Configured models (AI_*_MODEL); absent means each provider's default. */
  readonly models?: ModelSelection | undefined;
}

export async function checkFeatureAndConsent(
  deps: Pick<CheckAndReserveDeps, 'featureFlags' | 'consentStore'>,
  params: FeatureAndConsentCheckParams,
): Promise<Result<void, AppError>> {
  // 1. Kill switch check (fail-closed)
  const isEnabled = await deps.featureFlags.isFeatureEnabled(params.feature);
  if (!isEnabled) {
    return err(unavailable(`AI feature '${params.feature}' is temporarily disabled`));
  }

  // 2. Consent check
  if (requiresUserConsent(params.feature)) {
    const consentRes = await deps.consentStore.findConsent(
      params.callerUserId,
      params.feature,
      params.provider,
    );
    if (!consentRes.ok) {
      return consentRes;
    }
    if (!isConsentValid(consentRes.value, params.feature)) {
      return err(
        forbidden(`User '${params.callerUserId}' has not consented to AI feature '${params.feature}'`),
      );
    }
  }

  return ok(undefined);
}

export async function checkAndReserve(
  deps: CheckAndReserveDeps,
  params: GuardrailCheckParams,
): Promise<Result<ReservedLedger, AppError>> {
  const access = await checkFeatureAndConsent(deps, params);
  if (!access.ok) {
    return access;
  }

  // 3. Worst-case cost estimation
  const worstCaseCost = estimateWorstCaseCost(
    params.feature,
    params.promptLengthChars,
    params.maxOutputTokens,
    params.provider,
    deps.models,
  );

  // 4. Atomic quota reservation with TTL
  const now = deps.clock.now();
  const expiresAt = new Date(now.getTime() + DEFAULT_BUDGET_LIMITS.reservationTtlSeconds * 1000);

  const reservation: UsageReservation = {
    id: params.id,
    callerService: params.callerService,
    callerUserId: params.callerUserId,
    feature: params.feature,
    provider: params.provider,
    model: params.model,
    reservedCostMicroUsd: worstCaseCost,
    idempotencyKey: params.idempotencyKey,
    expiresAt,
  };

  const reserved = await deps.usageStore.reserveUsage(reservation);
  if (!reserved.ok) {
    // If the usage store returned RATE_LIMITED, forward it
    return reserved;
  }

  return reserved;
}
