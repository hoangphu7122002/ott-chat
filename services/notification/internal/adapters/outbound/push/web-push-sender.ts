import { createHash } from 'node:crypto';
import type { PushOutcome, WebPushSender } from '@notification/application/ports.js';
import type { WebPushSubscription } from '@notification/domain/device.js';
import type { NotificationPush, PushPayload } from '@notification/domain/push-message.js';
import { encryptPayload } from './web-push-encryption.js';
import { isValidVapidSubject, parseVapidKeys, vapidAuthorization, type VapidKeys } from './vapid.js';

/**
 * D-191 — a `WebPushSender` over the Web Push protocol (RFC 8030), VAPID-authenticated (RFC 8292),
 * payload encrypted per RFC 8291, all on `node:crypto` and `fetch`: no `web-push` dependency.
 *
 * **Degrades to a no-op** (`skipped`) whenever there is nothing to send with: no key parameters, an
 * unreadable pair, a key pair that is not P-256, or no valid `VAPID_SUBJECT`. Web Push is switched on
 * by writing two SSM parameters after this ships (`docs/ops/web-push.md`), so "not configured yet" is a
 * normal state and must not park every message in the DLQ. The verdict is remembered for a minute so
 * an unconfigured environment costs one SSM read a minute, not one per device.
 *
 * What a push service says, and what it means here:
 *
 * | response | outcome |
 * |---|---|
 * | 201 (any 2xx) | `sent` |
 * | 404, 410 | `unregistered` — the subscription is gone (uninstalled, revoked, expired): retire it |
 * | 429, 5xx, network, timeout | `retry` — SQS redelivers; the push channel withholds its claim |
 * | 413 | `rejected` — our payload is over the service's limit; retiring devices for it would empty the table |
 * | other 4xx (400, 401, 403) | `rejected` — logged by status only. 403 is a key that does not match the subscription (VAPID rotated) or a bad JWT; neither is fixed by a retry |
 *
 * Every request carries `TTL` of one day (a message nobody opened for a day is stale), `Urgency: high`
 * (a chat message is wanted now, and Apple/FCM deliver it past battery saver) and `Topic` = the
 * notification's `tag` (a conversation, a mention in it, a message's reactions, a friend request, a
 * group), so a service holding an undelivered push replaces it with the newer one instead of
 * stacking them (the same collapse the notification `tag` gives once shown).
 *
 * Secrets: the private key, the subscription keys and the endpoint (it is a bearer capability: whoever
 * has it and the keys can push to that device) are never logged, nor is a message.
 */

export const TTL_SECONDS = 86_400;
/** The encrypted body must stay under the 4096 bytes every push service accepts; the plaintext is held well below that. */
export const MAX_PAYLOAD_BYTES = 3_500;
const REQUEST_TIMEOUT_MS = 5000;
const UNCONFIGURED_RETRY_MS = 60_000;

/** Parameter-store failures that mean "not configured here", as opposed to "try again". */
const NOT_CONFIGURED = /ParameterNotFound|AccessDenied|unreadable: Error$/;

export interface WebPushSenderOptions {
  /** The VAPID pair, or rejects when it cannot be read (two SSM parameters, deployed). */
  readonly readVapidKeys: () => Promise<{ readonly publicKey: string; readonly privateKey: string }>;
  /** `mailto:` or `https:` contact for the push service; absent or invalid means not configured. */
  readonly subject: string | undefined;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly log?: Pick<Console, 'error' | 'warn'>;
}

export const noopWebPushSender: WebPushSender = { send: () => Promise.resolve('skipped') };

/** What the service worker reads: the same facts as the FCM notification and data message. */
export const webPushBody = (push: NotificationPush): Buffer =>
  Buffer.from(
    JSON.stringify({ type: push.type, title: push.title, body: push.body, tag: push.tag, data: push.data }),
  );

/**
 * RFC 8030 `Topic`: at most 32 characters of the URL-safe base64 alphabet. A bare conversation id (a
 * message's tag) is a UUID, whose 32 hex digits fit once the hyphens go; every other tag
 * (`mention:<id>`, `reaction:<id>`, …) is hashed to fit. Distinct tags give distinct topics, so a
 * mention never replaces the plain message pending beside it.
 */
export const topicFor = (tag: string): string => {
  const compact = tag.replace(/-/g, '');
  return /^[A-Za-z0-9_-]{1,32}$/.test(compact)
    ? compact
    : createHash('sha256').update(tag).digest('base64url').slice(0, 32);
};

export const createWebPushSender = (options: WebPushSenderOptions): WebPushSender => {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const log = options.log ?? console;

  let unconfiguredUntil = 0;
  let loaded: { readonly raw: string; readonly keys: VapidKeys } | null = null;

  const loadKeys = async (): Promise<VapidKeys | 'skipped' | 'retry'> => {
    if (now() < unconfiguredUntil) return 'skipped';
    if (options.subject === undefined || !isValidVapidSubject(options.subject)) {
      unconfiguredUntil = now() + UNCONFIGURED_RETRY_MS;
      log.warn('push: VAPID_SUBJECT is missing or not a mailto:/https: URL, sending no web push');
      return 'skipped';
    }
    let pair: { readonly publicKey: string; readonly privateKey: string };
    try {
      pair = await options.readVapidKeys();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '';
      if (NOT_CONFIGURED.test(message)) {
        unconfiguredUntil = now() + UNCONFIGURED_RETRY_MS;
        log.warn('push: no VAPID keys configured, sending no web push');
        return 'skipped';
      }
      log.error('push: VAPID keys could not be read, will retry');
      return 'retry';
    }
    const raw = `${pair.publicKey}\n${pair.privateKey}`;
    if (loaded?.raw !== raw) {
      const keys = parseVapidKeys(pair.publicKey, pair.privateKey);
      if (keys === null) {
        unconfiguredUntil = now() + UNCONFIGURED_RETRY_MS;
        log.error('push: the VAPID keys are not a P-256 key pair, sending no web push');
        return 'skipped';
      }
      loaded = { raw, keys };
    }
    return loaded.keys;
  };

  const sendNotification = async (
    subscription: WebPushSubscription,
    push: NotificationPush,
  ): Promise<PushOutcome> => {
    const keys = await loadKeys();
    if (typeof keys === 'string') return keys;

    const plaintext = webPushBody(push);
    if (plaintext.length > MAX_PAYLOAD_BYTES) {
      log.error('push: web push payload over the size limit, not sent');
      return 'rejected';
    }
    let body: Buffer;
    let authorization: string;
    try {
      body = encryptPayload(plaintext, subscription.p256dh, subscription.auth);
      authorization = vapidAuthorization(keys, subscription.endpoint, options.subject ?? '', now());
    } catch {
      // A p256dh that is not a point on the curve, or an endpoint that is not a URL: this subscription can never work.
      return 'unregistered';
    }

    let response: Response;
    try {
      response = await doFetch(subscription.endpoint, {
        method: 'POST',
        headers: {
          authorization,
          'content-encoding': 'aes128gcm',
          'content-type': 'application/octet-stream',
          ttl: String(TTL_SECONDS),
          urgency: 'high',
          topic: topicFor(push.tag),
        },
        body: new Uint8Array(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      return 'retry';
    }
    // The body is never read: it can echo nothing we need and nothing we may log.
    void response.body?.cancel().catch(() => undefined);

    if (response.ok) return 'sent';
    const status = response.status;
    if (status === 404 || status === 410) return 'unregistered';
    if (status === 429 || status >= 500) return 'retry';
    log.error(`push: a push service refused a web push (${status})`);
    return 'rejected';
  };

  return {
    async send(subscription: WebPushSubscription, payload: PushPayload): Promise<PushOutcome> {
      switch (payload.type) {
        case 'message':
        case 'mention':
        case 'reaction':
        case 'friend_request':
        case 'group_added':
          return sendNotification(subscription, payload);
        case 'call':
          // Phase C (FR-14): a ring cannot be a web push on iOS (a visible notification only); not built.
          log.error('push: call payloads are not implemented');
          return 'rejected';
      }
    },
  };
};
