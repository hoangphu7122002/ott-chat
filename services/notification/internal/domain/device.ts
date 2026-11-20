import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';

/**
 * D-189 — a device that may be sent a phone notification: one installed copy of the
 * Android app, identified by its FCM registration token. GLOSSARY "Device".
 */

/** Only Android registers (D-189). A vocabulary that grows, so a parsed union and not a CHECK (D-105). */
export type DevicePlatform = 'android';
export const DEVICE_PLATFORMS: readonly DevicePlatform[] = ['android'];

/**
 * How many devices one person may have registered. A business rule, so here and not in the
 * schema (D-105): a person has a phone or two; a table row per sign-in on a thousand phones
 * is a script. The oldest by `last_seen_at` is retired first — the one least likely to be live.
 */
export const MAX_DEVICES_PER_USER = 10;

/**
 * FCM registration tokens are ~160 characters of `[A-Za-z0-9:_-]`. The bounds are
 * generous on purpose (Google has changed the length before) and exist to refuse junk,
 * not to validate Google's format; FCM itself answers 400/404 for a token it does not know.
 */
export const TOKEN_MIN_LENGTH = 20;
export const TOKEN_MAX_LENGTH = 512;
const TOKEN_PATTERN = /^[A-Za-z0-9:_.-]+$/;

export const APP_VERSION_MAX_LENGTH = 40;

export type DeviceToken = string & { readonly __brand: 'DeviceToken' };

export interface DeviceRegistration {
  readonly token: DeviceToken;
  readonly platform: DevicePlatform;
  readonly appVersion: string | null;
}

export const createDeviceToken = (raw: string): Result<DeviceToken, AppError> => {
  if (raw.length < TOKEN_MIN_LENGTH || raw.length > TOKEN_MAX_LENGTH || !TOKEN_PATTERN.test(raw)) {
    return err(invalid('not a valid device token'));
  }
  return ok(raw as DeviceToken);
};

export const parseDevicePlatform = (raw: string): Result<DevicePlatform, AppError> =>
  (DEVICE_PLATFORMS as readonly string[]).includes(raw)
    ? ok(raw as DevicePlatform)
    : err(invalid(`platform must be one of: ${DEVICE_PLATFORMS.join(', ')}`));

export const createDeviceRegistration = (raw: {
  readonly token: string;
  readonly platform: string;
  readonly appVersion?: string | undefined;
}): Result<DeviceRegistration, AppError> => {
  const token = createDeviceToken(raw.token);
  if (!token.ok) return token;
  const platform = parseDevicePlatform(raw.platform);
  if (!platform.ok) return platform;
  const appVersion = raw.appVersion?.trim() ?? '';
  if (appVersion.length > APP_VERSION_MAX_LENGTH) {
    return err(invalid(`appVersion must be at most ${APP_VERSION_MAX_LENGTH} characters`));
  }
  return ok({
    token: token.value,
    platform: platform.value,
    appVersion: appVersion === '' ? null : appVersion,
  });
};
