import type { AppError, Result } from '@ott/kernel';
import { createDeviceToken } from '@notification/domain/device.js';
import type { Clock, DeviceRepository } from './ports.js';

/**
 * FR-8.5, D-189 — `DELETE /devices/{token}`, called on sign-out so the next person to sign in
 * on this phone is not sent the previous person's messages. The caller's own device only;
 * anything else is a successful no-op (see `DeviceRepository.unregister`).
 */
export const unregisterDevice = async (
  ports: { devices: DeviceRepository; clock: Clock },
  input: { readonly userId: string; readonly token: string },
): Promise<Result<void, AppError>> => {
  const token = createDeviceToken(input.token);
  if (!token.ok) return token;
  return ports.devices.unregister(input.userId, token.value, ports.clock.now());
};
