import type { AppError, Result } from '@ott/kernel';
import {
  createDeviceRegistration,
  MAX_DEVICES_PER_USER,
  type RawDeviceRegistration,
} from '@notification/domain/device.js';
import type { Clock, DeviceRepository } from './ports.js';

/**
 * FR-8.5, FR-8.6, D-189, D-191 — a device tells the server it can be sent phone notifications:
 * `POST /devices`. Two kinds register: the Android app with its FCM token, and a browser (the iPhone
 * PWA included) with its Web Push subscription. The parse is the domain's (token shape, platform,
 * endpoint allow-list, key sizes); the upsert and the per-user cap are the repository's contract.
 * Called again on every launch and on every token refresh, so it must stay cheap and idempotent.
 */
export const registerDevice = async (
  ports: { devices: DeviceRepository; clock: Clock },
  input: RawDeviceRegistration & { readonly userId: string },
): Promise<Result<void, AppError>> => {
  const registration = createDeviceRegistration(input);
  if (!registration.ok) return registration;
  return ports.devices.register(
    {
      userId: input.userId,
      token: registration.value.token,
      provider: registration.value.provider,
      platform: registration.value.platform,
      appVersion: registration.value.appVersion,
      webPush: registration.value.webPush,
      now: ports.clock.now(),
    },
    MAX_DEVICES_PER_USER,
  );
};
