import { createHash } from 'node:crypto';
import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';

/**
 * D-189, D-191 — a device that may be sent a phone notification: one installed copy of the Android
 * app (identified by its FCM registration token) or one browser push subscription (a Web Push
 * endpoint with its keys, for the iPhone PWA and for desktop/Android browsers). GLOSSARY "Device",
 * "Web Push subscription".
 */

/** How a notification reaches the device. A vocabulary that grows, so a parsed union and not a CHECK (D-105). */
export type DeviceProvider = 'fcm' | 'webpush';
export const DEVICE_PROVIDERS: readonly DeviceProvider[] = ['fcm', 'webpush'];

/**
 * What the device is. FCM registers only the Android app (D-189; iOS is the PWA and goes through Web
 * Push, D-191); a Web Push subscription is `web` whichever browser made it.
 */
export type DevicePlatform = 'android' | 'web';
export const FCM_PLATFORMS: readonly DevicePlatform[] = ['android'];

/**
 * How many devices one person may have registered, **both providers together**. A business rule, so
 * here and not in the schema (D-105): a person has a phone or two and a browser or two; a table row
 * per sign-in on a thousand phones is a script. The oldest by `last_seen_at` is retired first — the
 * one least likely to be live.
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
export const USER_AGENT_MAX_LENGTH = 300;

export type DeviceToken = string & { readonly __brand: 'DeviceToken' };

/** What a Web Push send needs: where to POST, and the browser's keys to encrypt to (RFC 8291). */
export interface WebPushSubscription {
  readonly endpoint: string;
  /** The browser's ECDH public key (P-256, uncompressed, 65 bytes), base64url. */
  readonly p256dh: string;
  /** The browser's 16-byte authentication secret, base64url. */
  readonly auth: string;
}

export interface DeviceRegistration {
  readonly provider: DeviceProvider;
  /** FCM: the registration token. Web Push: `webPushDeviceKey(endpoint)`. The one handle `DELETE /devices/:token` names. */
  readonly token: DeviceToken;
  readonly platform: DevicePlatform;
  readonly appVersion: string | null;
  /** Present exactly when `provider` is `webpush`. */
  readonly webPush: (WebPushSubscription & { readonly userAgent: string | null }) | null;
}

export const createDeviceToken = (raw: string): Result<DeviceToken, AppError> => {
  if (raw.length < TOKEN_MIN_LENGTH || raw.length > TOKEN_MAX_LENGTH || !TOKEN_PATTERN.test(raw)) {
    return err(invalid('not a valid device token'));
  }
  return ok(raw as DeviceToken);
};

export const parseDeviceProvider = (raw: string): Result<DeviceProvider, AppError> =>
  (DEVICE_PROVIDERS as readonly string[]).includes(raw)
    ? ok(raw as DeviceProvider)
    : err(invalid(`provider must be one of: ${DEVICE_PROVIDERS.join(', ')}`));

/** The platform an FCM registration may claim. */
export const parseDevicePlatform = (raw: string): Result<DevicePlatform, AppError> =>
  (FCM_PLATFORMS as readonly string[]).includes(raw)
    ? ok(raw as DevicePlatform)
    : err(invalid(`platform must be one of: ${FCM_PLATFORMS.join(', ')}`));

// ---------------------------------------------------------------------------------------------
// Web Push (D-191)
// ---------------------------------------------------------------------------------------------

/**
 * The push services a browser's subscription can name. **This list is the SSRF guard**: the server
 * POSTs to whatever endpoint a signed-in caller registers, so an unlisted host (an internal address,
 * a metadata service, someone's server collecting our JWTs) must never be stored. Exact hosts and
 * `*.suffix` families, over https on the default port only:
 *
 * - Chrome/Edge/Android/Opera/Brave   `fcm.googleapis.com`
 * - Firefox                            `updates.push.services.mozilla.com`
 * - Safari, the iPhone PWA             `*.push.apple.com` (`web.push.apple.com`)
 * - Edge on Windows (legacy WNS)       `*.notify.windows.com`
 */
export const PUSH_SERVICE_HOSTS: readonly string[] = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
];
export const PUSH_SERVICE_HOST_SUFFIXES: readonly string[] = ['.push.apple.com', '.notify.windows.com'];

/** A subscription endpoint is ~200 characters in practice; the bound refuses junk. */
export const ENDPOINT_MAX_LENGTH = 1024;

export const isAllowedPushHost = (hostname: string): boolean => {
  const host = hostname.toLowerCase();
  return (
    PUSH_SERVICE_HOSTS.includes(host) || PUSH_SERVICE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
  );
};

/** https, no credentials, default port, an allow-listed push service. Returns the URL as written. */
export const createPushEndpoint = (raw: string): Result<string, AppError> => {
  if (raw.length === 0 || raw.length > ENDPOINT_MAX_LENGTH) return err(invalid('not a valid push endpoint'));
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return err(invalid('not a valid push endpoint'));
  }
  const clean = url.protocol === 'https:' && url.username === '' && url.password === '' && url.port === '';
  if (!clean || !isAllowedPushHost(url.hostname))
    return err(invalid('push endpoint is not a known push service'));
  return ok(raw);
};

const BASE64URL = /^[A-Za-z0-9_-]+$/;

const decodedBytes = (raw: string): Buffer | null =>
  BASE64URL.test(raw) ? Buffer.from(raw, 'base64url') : null;

/** An uncompressed P-256 point: 65 bytes starting 0x04. Whether it is *on the curve* is the sender's to find out. */
export const createP256dh = (raw: string): Result<string, AppError> => {
  const bytes = decodedBytes(raw);
  return bytes !== null && bytes.length === 65 && bytes[0] === 0x04
    ? ok(raw)
    : err(invalid('keys.p256dh is not a P-256 public key'));
};

/** RFC 8291's authentication secret is 16 bytes. */
export const createAuthSecret = (raw: string): Result<string, AppError> => {
  const bytes = decodedBytes(raw);
  return bytes !== null && bytes.length === 16 ? ok(raw) : err(invalid('keys.auth is not a 16-byte secret'));
};

/**
 * The handle of a Web Push device: the lowercase hex SHA-256 of its endpoint. A browser computes the
 * same from `subscription.endpoint` (`crypto.subtle.digest`), so it can retire its own device with
 * `DELETE /devices/<key>` without the server ever sending it a handle, and the long URL stays out of
 * the request path. 64 characters of `[0-9a-f]`: it passes `createDeviceToken`.
 */
export const webPushDeviceKey = (endpoint: string): DeviceToken =>
  createHash('sha256').update(endpoint).digest('hex') as DeviceToken;

export interface RawDeviceRegistration {
  /** Absent means `fcm`: the Android app sends no provider. */
  readonly provider?: string | undefined;
  // FCM
  readonly token?: string | undefined;
  readonly platform?: string | undefined;
  readonly appVersion?: string | undefined;
  // Web Push
  readonly subscription?:
    | {
        readonly endpoint: string;
        readonly keys: { readonly p256dh: string; readonly auth: string };
      }
    | undefined;
  readonly userAgent?: string | undefined;
}

const createFcmRegistration = (raw: RawDeviceRegistration): Result<DeviceRegistration, AppError> => {
  const token = createDeviceToken(raw.token ?? '');
  if (!token.ok) return token;
  const platform = parseDevicePlatform(raw.platform ?? '');
  if (!platform.ok) return platform;
  const appVersion = raw.appVersion?.trim() ?? '';
  if (appVersion.length > APP_VERSION_MAX_LENGTH) {
    return err(invalid(`appVersion must be at most ${APP_VERSION_MAX_LENGTH} characters`));
  }
  return ok({
    provider: 'fcm',
    token: token.value,
    platform: platform.value,
    appVersion: appVersion === '' ? null : appVersion,
    webPush: null,
  });
};

const createWebPushRegistration = (raw: RawDeviceRegistration): Result<DeviceRegistration, AppError> => {
  if (raw.subscription === undefined) return err(invalid('subscription is required for provider webpush'));
  const endpoint = createPushEndpoint(raw.subscription.endpoint);
  if (!endpoint.ok) return endpoint;
  const p256dh = createP256dh(raw.subscription.keys.p256dh);
  if (!p256dh.ok) return p256dh;
  const auth = createAuthSecret(raw.subscription.keys.auth);
  if (!auth.ok) return auth;
  // A user agent is a label for a human, never trusted: one line, bounded.
  const userAgent = (raw.userAgent ?? '').replace(/\s+/g, ' ').trim().slice(0, USER_AGENT_MAX_LENGTH);
  return ok({
    provider: 'webpush',
    token: webPushDeviceKey(endpoint.value),
    platform: 'web',
    appVersion: null,
    webPush: {
      endpoint: endpoint.value,
      p256dh: p256dh.value,
      auth: auth.value,
      userAgent: userAgent === '' ? null : userAgent,
    },
  });
};

export const createDeviceRegistration = (
  raw: RawDeviceRegistration,
): Result<DeviceRegistration, AppError> => {
  const provider = parseDeviceProvider(raw.provider ?? 'fcm');
  if (!provider.ok) return provider;
  return provider.value === 'fcm' ? createFcmRegistration(raw) : createWebPushRegistration(raw);
};
