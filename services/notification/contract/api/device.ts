/**
 * The wire shapes of the device routes (D-189). **Defined once and imported** (D-68):
 * the web client reads this file, so a change here fails to compile on both sides.
 *
 * A *device* here is one installed copy of the Android app that can be sent a phone
 * notification (its FCM registration token), or one browser's Web Push subscription (D-191: the
 * iPhone PWA, desktop and Android browsers), owned by whoever last signed in on it.
 */

/** Only the sideloaded Android app registers an FCM token (D-189); iOS and browsers use Web Push (D-191). */
export type DevicePlatformDto = 'android';

/** `POST /api/v1/devices` (FCM) — idempotent: the same token twice is one device, `lastSeenAt` moves. */
export interface RegisterDeviceRequest {
  /** Absent means `fcm`. */
  readonly provider?: 'fcm';
  /** The FCM registration token the app got from `@capacitor/push-notifications`. */
  readonly token: string;
  readonly platform: DevicePlatformDto;
  /** The installed build's version name, so a bad build can be told apart in the table. Optional. */
  readonly appVersion?: string;
}

/** `201` — the response carries nothing the app could use; the token is the only handle. */
export interface RegisterDeviceResponse {
  readonly registered: true;
}

/**
 * `POST /api/v1/devices` (Web Push, D-191) — the browser's `PushSubscription.toJSON()` shape, so the
 * client sends what `pushManager.subscribe` returned. Idempotent by endpoint.
 *
 * The server refuses an endpoint that is not `https` on a known push service
 * (`fcm.googleapis.com`, `updates.push.services.mozilla.com`, `*.push.apple.com`,
 * `*.notify.windows.com`): it POSTs to that URL, so an arbitrary one would be a way to make it call
 * anywhere (SSRF). 400 `INVALID` otherwise.
 */
export interface RegisterWebPushDeviceRequest {
  readonly provider: 'webpush';
  readonly subscription: {
    readonly endpoint: string;
    readonly keys: {
      /** The browser's P-256 public key, base64url (65 bytes decoded). */
      readonly p256dh: string;
      /** The browser's authentication secret, base64url (16 bytes decoded). */
      readonly auth: string;
    };
  };
  /** `navigator.userAgent`, to tell devices apart. Optional; shortened by the server. */
  readonly userAgent?: string;
}

/**
 * `DELETE /api/v1/devices/{key}` retires a device. For FCM the key is the registration token. For
 * Web Push it is the **lowercase hex SHA-256 of the subscription endpoint** (64 characters), which the
 * browser computes itself: there is no handle to remember.
 */
