import type { AppError, Result } from '@ott/kernel';
import type { PushPreferences, PushPreferencesPatch } from '@notification/domain/push-preferences.js';
import type { Clock, PreferenceRepository } from './ports.js';

/** FR-8.7, D-193 — `GET /notification-preferences`: the caller's settings, or the defaults. */
export const getPushPreferences = (
  ports: { preferences: PreferenceRepository },
  userId: string,
): Promise<Result<PushPreferences, AppError>> => ports.preferences.get(userId);

/**
 * FR-8.7, D-193 — `PUT /notification-preferences`: save the switches the patch names, keep the rest,
 * answer with the full set. The patch has been parsed by the domain (`parsePushPreferencesPatch`).
 */
export const updatePushPreferences = (
  ports: { preferences: PreferenceRepository; clock: Clock },
  userId: string,
  patch: PushPreferencesPatch,
): Promise<Result<PushPreferences, AppError>> => ports.preferences.update(userId, patch, ports.clock.now());
