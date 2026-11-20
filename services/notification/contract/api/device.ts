/**
 * The wire shapes of the device routes (D-189). **Defined once and imported** (D-68):
 * the web client reads this file, so a change here fails to compile on both sides.
 *
 * A *device* here is one installed copy of the Android app that can be sent a phone
 * notification: its FCM registration token, owned by whoever last signed in on it.
 */

/** Only the sideloaded Android app registers today (D-189); iOS is the PWA and has no push. */
export type DevicePlatformDto = 'android';

/** `POST /api/v1/devices` — idempotent: the same token twice is one device, `lastSeenAt` moves. */
export interface RegisterDeviceRequest {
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
