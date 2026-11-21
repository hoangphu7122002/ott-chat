import type { RegisterWebPushDeviceRequest } from '@web/modules/push/types';

/**
 * FR-8.6, D-191 — the client-side rules of Web Push, as pure functions: what Settings offers on this
 * browser, how a `PushSubscription` becomes the request, how the endpoint becomes the handle the
 * server retires it by. The service worker, `PushManager` and the HTTP call are I/O and live in
 * `services/`.
 */

/** The slice of `window` / `navigator` the decision reads: a plain object, so it tests without a browser. */
export interface WebPushEnv {
  /** Inside the Capacitor shell: it keeps FCM (D-189) and never uses Web Push. */
  readonly native: boolean;
  readonly userAgent: string;
  readonly maxTouchPoints: number;
  /** `navigator.standalone === true` or `(display-mode: standalone)`: running from the Home Screen. */
  readonly standalone: boolean;
  readonly hasServiceWorker: boolean;
  readonly hasPushManager: boolean;
  readonly hasNotification: boolean;
  /** `Notification.permission`, when the API exists. */
  readonly permission?: NotificationPermission | undefined;
}

/**
 * What Settings shows:
 * - `hidden`: nothing to offer. The native app, or a build with no VAPID key, or a browser with no push
 *   (a desktop Safari older than 16, a web view). The row is not drawn: no switch that cannot work;
 * - `needs-install`: an iPhone/iPad tab. iOS 16.4+ gives push to a site **only from the Home Screen**,
 *   so the row says to add it first and offers nothing to tap;
 * - `denied`: the person said no in the browser; the page cannot ask again, so the row says where to change it;
 * - `ready`: the switch works. The permission prompt (when still undecided) opens on the tap, never earlier.
 */
export type WebPushSupport = 'hidden' | 'needs-install' | 'denied' | 'ready';

/** An iPhone, iPod or iPad. iPadOS 13+ sends a Mac user agent; only a touch screen gives it away. */
export function isAppleTouchDevice(userAgent: string, maxTouchPoints: number): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return true;
  return /Macintosh/i.test(userAgent) && maxTouchPoints > 1;
}

export function webPushSupport(env: WebPushEnv, vapidPublicKey: string | undefined): WebPushSupport {
  if (env.native) return 'hidden';
  if (vapidPublicKey === undefined || vapidPublicKey === '') return 'hidden';
  // iOS exposes `PushManager` only inside the installed app, so the install case is decided before the API check.
  if (isAppleTouchDevice(env.userAgent, env.maxTouchPoints) && !env.standalone) return 'needs-install';
  if (!env.hasServiceWorker || !env.hasPushManager || !env.hasNotification) return 'hidden';
  if (env.permission === 'denied') return 'denied';
  return 'ready';
}

/**
 * What the Settings row draws: a switch state plus one line of status. `subscribed` is whether this
 * browser holds a push subscription now (the browser's own answer, not a stored flag: it is what
 * actually receives the message).
 */
export type WebPushView = 'hidden' | 'loading' | 'needs-install' | 'denied' | 'on' | 'off' | 'failed';

export function webPushView(facts: {
  readonly support: WebPushSupport;
  /** `null`: not read yet. */
  readonly subscribed: boolean | null;
  /** The last switch attempt failed for a reason that is not the person's refusal. */
  readonly failed: boolean;
}): WebPushView {
  if (facts.support === 'hidden') return 'hidden';
  if (facts.support === 'needs-install') return 'needs-install';
  if (facts.support === 'denied') return 'denied';
  if (facts.subscribed === null) return 'loading';
  if (facts.subscribed) return 'on';
  return facts.failed ? 'failed' : 'off';
}

/** The VAPID public key (base64url) as the bytes `pushManager.subscribe` wants. */
export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const raw = atob((base64Url + padding).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

/** Bytes to base64url without padding: the encoding the server stores and `p256dh`/`auth` travel in. */
export function bytesToBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  let binary = '';
  for (const byte of bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Lowercase hex, two digits per byte. */
export function bytesToHex(bytes: ArrayBuffer | Uint8Array): string {
  return Array.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

/**
 * The handle the server retires a Web Push device by: the lowercase hex SHA-256 of the subscription
 * endpoint (`webPushDeviceKey` in `services/notification/internal/domain/device.ts`; the contract
 * documents it). The browser works it out from its own subscription, so nothing has to be remembered
 * across a reload or a sign-out.
 */
export async function endpointKey(
  endpoint: string,
  digest: (data: Uint8Array<ArrayBuffer>) => Promise<ArrayBuffer> = (data) =>
    crypto.subtle.digest('SHA-256', data),
): Promise<string> {
  const data = new Uint8Array(new TextEncoder().encode(endpoint));
  return bytesToHex(await digest(data));
}

/** The slice of a `PushSubscription` the request is built from (`getKey` is the portable way to read the keys). */
export interface SubscriptionLike {
  readonly endpoint: string;
  getKey(name: 'p256dh' | 'auth'): ArrayBuffer | null;
}

/** `null` when the browser handed back a subscription without its keys: it cannot receive an encrypted message. */
export function subscriptionRequest(
  subscription: SubscriptionLike,
  userAgent: string,
): RegisterWebPushDeviceRequest | null {
  const p256dh = subscription.getKey('p256dh');
  const auth = subscription.getKey('auth');
  if (p256dh === null || auth === null) return null;
  return {
    provider: 'webpush',
    subscription: {
      endpoint: subscription.endpoint,
      keys: { p256dh: bytesToBase64Url(p256dh), auth: bytesToBase64Url(auth) },
    },
    // The server bounds it again; this only keeps the request small.
    userAgent: userAgent.slice(0, 300),
  };
}
