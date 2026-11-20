import type { AppError, Result } from '@ott/kernel';
import { createDeviceRegistration, MAX_DEVICES_PER_USER } from '@notification/domain/device.js';
import type { Clock, DeviceRepository } from './ports.js';

/**
 * FR-8.5, D-189 — the Android app tells the server it can be sent phone notifications:
 * `POST /devices`. The parse is the domain's (token shape, platform, version length); the
 * upsert and the per-user cap are the repository's contract. Called again on every launch and
 * on every FCM token refresh, so it must stay cheap and idempotent.
 */
export const registerDevice = async (
  ports: { devices: DeviceRepository; clock: Clock },
  input: {
    readonly userId: string;
    readonly token: string;
    readonly platform: string;
    readonly appVersion?: string | undefined;
  },
): Promise<Result<void, AppError>> => {
  const registration = createDeviceRegistration(input);
  if (!registration.ok) return registration;
  return ports.devices.register(
    {
      userId: input.userId,
      token: registration.value.token,
      platform: registration.value.platform,
      appVersion: registration.value.appVersion,
      now: ports.clock.now(),
    },
    MAX_DEVICES_PER_USER,
  );
};
