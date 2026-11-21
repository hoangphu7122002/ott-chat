import type { PushOutcome, PushSender } from '@notification/application/ports.js';
import type { NotificationPush, PushPayload } from '@notification/domain/push-message.js';
import {
  GOOGLE_TOKEN_URL,
  parseServiceAccount,
  signAssertion,
  type ServiceAccount,
} from './service-account.js';

/**
 * D-189 — a `PushSender` over FCM HTTP v1 (`POST /v1/projects/<id>/messages:send`).
 *
 * **Degrades to a no-op** (`skipped`) whenever there is nothing to send with: no credentials
 * parameter, an unreadable one, or one that is not a service-account key. The Firebase project is
 * created by hand after this ships (`docs/ops/android-push-firebase.md`), so "not configured yet"
 * is a normal state and must not park every message in the DLQ. The verdict is remembered for a
 * minute so an unconfigured environment costs one SSM read a minute, not one per device.
 *
 * Outcomes follow the FCM error model (error codes in `error.details[].errorCode`):
 *
 * | response | outcome |
 * |---|---|
 * | 200 | `sent` |
 * | 404 `UNREGISTERED` | `unregistered` — retire the device |
 * | 400 `INVALID_ARGUMENT` naming `message.token` | `unregistered` (the token is not an FCM token) |
 * | 400 `INVALID_ARGUMENT` otherwise | `rejected` — a bad payload is ours; retiring tokens for it would empty the table |
 * | 403 `SENDER_ID_MISMATCH` | `unregistered` — the token belongs to another Firebase project |
 * | 401 | `retry` after dropping the cached access token |
 * | 429, 5xx, network, timeout | `retry` |
 * | other 4xx | `rejected` |
 *
 * Secrets: the key and the access token are never logged, and neither is a registration token
 * or a message. A log line carries the status and FCM's error code only.
 */

const FCM_URL = (projectId: string): string =>
  `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;

/** A message nobody opened for a day is stale. */
const TTL = '86400s';
const REQUEST_TIMEOUT_MS = 5000;
const UNCONFIGURED_RETRY_MS = 60_000;
/** An access token is renewed this long before it expires. */
const TOKEN_EXPIRY_MARGIN_MS = 60_000;

/** Parameter-store failures that mean "not configured here", as opposed to "try again". */
const NOT_CONFIGURED = /ParameterNotFound|AccessDenied|unreadable: Error$/;

export interface FcmSenderOptions {
  /** The service-account JSON text, or rejects when it cannot be read (an SSM parameter, deployed). */
  readonly readServiceAccountJson: () => Promise<string>;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly log?: Pick<Console, 'error' | 'warn'>;
}

interface AccessToken {
  readonly value: string;
  readonly expiresAt: number;
}

interface FcmErrorBody {
  readonly error?: {
    readonly status?: string;
    readonly details?: readonly {
      readonly errorCode?: string;
      readonly fieldViolations?: readonly { readonly field?: string }[];
    }[];
  };
}

export const noopPushSender: PushSender = { send: () => Promise.resolve('skipped') };

export const createFcmSender = (options: FcmSenderOptions): PushSender => {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const log = options.log ?? console;

  let unconfiguredUntil = 0;
  let account: { readonly raw: string; readonly value: ServiceAccount } | null = null;
  let accessToken: AccessToken | null = null;
  let inflightToken: Promise<AccessToken | 'rejected' | 'retry'> | null = null;

  const loadAccount = async (): Promise<ServiceAccount | 'skipped' | 'retry'> => {
    if (now() < unconfiguredUntil) return 'skipped';
    let raw: string;
    try {
      raw = await options.readServiceAccountJson();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '';
      if (NOT_CONFIGURED.test(message)) {
        unconfiguredUntil = now() + UNCONFIGURED_RETRY_MS;
        log.warn('push: no FCM credentials configured, sending nothing');
        return 'skipped';
      }
      log.error('push: FCM credentials could not be read, will retry');
      return 'retry';
    }
    if (account?.raw !== raw) {
      const parsed = parseServiceAccount(raw);
      if (parsed === null) {
        unconfiguredUntil = now() + UNCONFIGURED_RETRY_MS;
        log.error('push: the FCM credentials are not a service-account key, sending nothing');
        return 'skipped';
      }
      account = { raw, value: parsed };
      accessToken = null; // a rotated key mints its own token
    }
    return account.value;
  };

  const mintAccessToken = async (sa: ServiceAccount): Promise<AccessToken | 'rejected' | 'retry'> => {
    try {
      const response = await doFetch(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: signAssertion(sa, now()),
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.status === 429 || response.status >= 500) return 'retry';
      if (!response.ok) {
        // 400/401: the key is revoked, malformed or the clock is wrong. A retry will not fix it.
        log.error(`push: Google refused the service-account key (${response.status})`);
        return 'rejected';
      }
      const body = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
      if (typeof body.access_token !== 'string') return 'retry';
      const lifetimeSec = typeof body.expires_in === 'number' ? body.expires_in : 3600;
      return { value: body.access_token, expiresAt: now() + lifetimeSec * 1000 - TOKEN_EXPIRY_MARGIN_MS };
    } catch {
      return 'retry';
    }
  };

  /** One token per container, shared by concurrent sends. */
  const getAccessToken = (sa: ServiceAccount): Promise<AccessToken | 'rejected' | 'retry'> => {
    if (accessToken !== null && accessToken.expiresAt > now()) return Promise.resolve(accessToken);
    inflightToken ??= mintAccessToken(sa)
      .then((minted) => {
        if (typeof minted !== 'string') accessToken = minted;
        return minted;
      })
      .finally(() => {
        inflightToken = null;
      });
    return inflightToken;
  };

  const sendNotification = async (token: string, push: NotificationPush): Promise<PushOutcome> => {
    const sa = await loadAccount();
    if (typeof sa === 'string') return sa;
    const access = await getAccessToken(sa);
    if (typeof access === 'string') return access;

    let response: Response;
    try {
      response = await doFetch(FCM_URL(sa.projectId), {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${access.value}` },
        body: JSON.stringify({
          message: {
            token,
            notification: { title: push.title, body: push.body },
            // FCM `data` values are strings, and this is what the app's tap handler reads.
            data: { ...push.data },
            // Always a visible notification at HIGH priority: FCM demotes high-priority messages that
            // show nothing. `tag` replaces the notification of the same tag on the device (repeats do
            // not stack); `channel_id` is one of the five `MainActivity` creates, per notification
            // kind, so a person can silence one kind in Android's settings. No `collapse_key`: FCM
            // keeps at most 4 distinct keys per device, and a busy offline phone has more conversations.
            android: {
              priority: 'HIGH',
              ttl: TTL,
              notification: { tag: push.tag, channel_id: push.channel },
            },
          },
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      return 'retry';
    }

    if (response.ok) return 'sent';
    return classifyFailure(response);
  };

  const classifyFailure = async (response: Response): Promise<PushOutcome> => {
    const status = response.status;
    if (status === 401) {
      accessToken = null; // expired or revoked early: the next send mints a fresh one
      return 'retry';
    }
    if (status === 429 || status >= 500) return 'retry';

    let body: FcmErrorBody = {};
    try {
      body = (await response.json()) as FcmErrorBody;
    } catch {
      // an error without a JSON body is classified by status alone
    }
    const details = body.error?.details ?? [];
    const errorCode =
      details.map((d) => d.errorCode).find((c) => c !== undefined) ?? body.error?.status ?? '';

    if (status === 404 || errorCode === 'UNREGISTERED') return 'unregistered';
    if (errorCode === 'SENDER_ID_MISMATCH') return 'unregistered';
    if (status === 400) {
      const namesToken = details.some((d) => d.fieldViolations?.some((v) => v.field === 'message.token'));
      if (namesToken) return 'unregistered';
    }
    log.error(`push: FCM refused a message (${status} ${errorCode === '' ? 'no code' : errorCode})`);
    return 'rejected';
  };

  return {
    async send(token: string, payload: PushPayload): Promise<PushOutcome> {
      switch (payload.type) {
        case 'message':
        case 'mention':
        case 'reaction':
        case 'friend_request':
        case 'group_added':
          return sendNotification(token, payload);
        case 'call':
          // Phase C (FR-14): an incoming call needs a high-priority data message the app turns into a
          // full-screen ring. Declared in the domain so this is the one place it lands; not built.
          log.error('push: call payloads are not implemented');
          return 'rejected';
      }
    },
  };
};
