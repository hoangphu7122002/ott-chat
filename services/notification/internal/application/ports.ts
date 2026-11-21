import type { AppError, Clock, Result } from '@ott/kernel';
import type { NotificationType } from '@notification/domain/notification-type.js';
import type { DevicePlatform, DeviceProvider, WebPushSubscription } from '@notification/domain/device.js';
import type { PushPayload } from '@notification/domain/push-message.js';
import type { PushPreferences, PushPreferencesPatch } from '@notification/domain/push-preferences.js';
import type { AccountDeletionStepReportedEvent } from '@identity/contract/events/account-deletion-step-reported.js';

export type { Clock };

/**
 * D-147 — what notification does when an account is deleted (FR-1.12): the
 * notifications **addressed to them** are soft-deleted (NFR-10), so nothing is
 * left to list or count. Notifications other people hold *about* them
 * (`actor_id`) stay — they are in someone else's inbox and read "Deleted user".
 * **Idempotent**: a second run matches nothing.
 */
export interface AccountErasure {
  eraseFor(recipientId: string, now: Date): Promise<Result<void, AppError>>;
}

/** Tells identity this service's part of a deletion is done (or has given up). */
export interface DeletionStepReporter {
  report(event: AccountDeletionStepReportedEvent): Promise<Result<void, AppError>>;
}

/**
 * `(eventId, handler)` is the idempotency key (D-56) — this string is the
 * `handler` half, shared by every use case in this service, and it must
 * never change once deployed: changing it would make every already-processed
 * event look unprocessed again.
 */
export const HANDLER_NAME = 'notification';

/**
 * D-189 — the phone-notification channel is its own handler of `MessageSent`, with its own
 * `(eventId, handler)` key: it must be retryable on its own (a 429 from FCM is retried by SQS)
 * without the in-app notification above having to run again, and the other way round. Like
 * `HANDLER_NAME`, never change it once deployed.
 */
export const PUSH_HANDLER_NAME = 'notification-push';

/**
 * `public.processed_events`, from this consumer's side (D-56). Keyed by
 * `(eventId, handler)`, never `eventId` alone — three consumers see the same
 * event, and a narrower key would let whichever ran first suppress the
 * other two.
 *
 * `claim` is the insert-before-act half of the pattern: call it before doing
 * anything else, and only act on `'claimed'`. `'duplicate'` means some
 * earlier delivery of this exact (event, handler) pair already ran — skip,
 * do not repeat the side effect.
 */
export interface EventStore {
  claim(eventId: string, handler: string): Promise<Result<'claimed' | 'duplicate', AppError>>;

  /**
   * Whether `(eventId, handler)` was already claimed. Read-only: the push channel uses it to skip
   * a finished event, then claims **after** it has sent, so a transient FCM failure leaves the
   * event retryable (`claim`-before-act would make the retry look like a duplicate).
   */
  has(eventId: string, handler: string): Promise<Result<boolean, AppError>>;
}

export interface MessageNotification {
  readonly id: string;
  /** `message` for an ordinary one; `mention` (FR-5.13) when the message names this recipient. */
  readonly type: NotificationType['value'];
  readonly recipientId: string;
  readonly conversationId: string;
  readonly messageId: string;
  readonly senderId: string;
  readonly preview: string;
  readonly createdAt: Date;
}

export interface ReactionNotificationUpsert {
  /** Used only if this call ends up creating a new row, never on a merge. */
  readonly id: string;
  readonly recipientId: string;
  readonly conversationId: string;
  readonly messageId: string;
  readonly reactorId: string;
  readonly reaction: string;
  readonly now: Date;
}

/** `notification.notifications` — the table this service owns. */
export interface NotificationRepository {
  createMessageNotifications(notifications: readonly MessageNotification[]): Promise<Result<void, AppError>>;

  /**
   * FR-8.2 — merges into the latest still-open reaction notification for
   * this (recipient, message) pair if it is within `windowMs`, otherwise
   * opens a new one. **One call, not a separate read-then-write**: SQS may
   * deliver two `ReactionAdded` events for the same message to two
   * concurrent Lambda invocations, and a read-decide-write split across
   * two round trips from application code cannot be made atomic — this
   * has to be the adapter's job, inside one transaction, serialised by an
   * advisory lock scoped to (recipientId, messageId). The coalesce-or-not
   * decision itself stays the pure, unit-tested `withinCoalesceWindow`
   * predicate from `domain/`; only the atomicity is a storage concern.
   */
  upsertReactionNotification(
    input: ReactionNotificationUpsert,
    windowMs: number,
  ): Promise<Result<void, AppError>>;
}

/** A device that may be sent a phone notification, as the push channel needs it. */
export interface Device {
  readonly userId: string;
  /** FCM: the registration token. Web Push: the endpoint hash (`webPushDeviceKey`). Both retire by it. */
  readonly token: string;
  readonly provider: DeviceProvider;
  /** Present exactly when `provider` is `webpush` (D-191). */
  readonly webPush: WebPushSubscription | null;
}

export interface DeviceRegistrationInput {
  readonly userId: string;
  readonly token: string;
  readonly provider: DeviceProvider;
  readonly platform: DevicePlatform;
  readonly appVersion: string | null;
  /** The subscription, exactly when `provider` is `webpush`. */
  readonly webPush: (WebPushSubscription & { readonly userAgent: string | null }) | null;
  readonly now: Date;
}

/** `notification.devices` — the table this service owns (D-189, D-191). */
export interface DeviceRepository {
  /**
   * **Idempotent upsert by token**: the same token again is one device with a newer
   * `last_seen_at`. A token is a physical install, so if it was registered to someone else (the
   * phone changed hands, or a sign-out never reached the server) or soft-deleted, it now belongs
   * to `userId` and is live again. Afterwards the user's live devices are cut to `maxPerUser`,
   * oldest `last_seen_at` retired first (soft delete) — both providers counted together.
   */
  register(input: DeviceRegistrationInput, maxPerUser: number): Promise<Result<void, AppError>>;

  /**
   * Retires `userId`'s device with this token (soft delete). **Idempotent**, and a token that is
   * not theirs or does not exist succeeds without effect: signing out must never fail, and one
   * person must not be able to retire another's device.
   */
  unregister(userId: string, token: string, now: Date): Promise<Result<void, AppError>>;

  /** Live devices of these users. */
  activeForUsers(userIds: readonly string[]): Promise<Result<readonly Device[], AppError>>;

  /** Retires tokens FCM (or a push service) said are dead, whoever owns them. Idempotent; an unknown token is ignored. */
  retire(tokens: readonly string[], now: Date): Promise<Result<void, AppError>>;
}

/**
 * D-193, FR-8.7 — `notification.push_preferences`: what each person wants a phone notification for.
 * A person who never chose has no row and gets `DEFAULT_PUSH_PREFERENCES`, so every read answers
 * with a full set of values and a caller never branches on "no row".
 */
export interface PreferenceRepository {
  /** One person's preferences (the defaults when they have no row). */
  get(userId: string): Promise<Result<PushPreferences, AppError>>;

  /** Every id asked for gets an entry; those with no row get the defaults. One query, however many. */
  forUsers(userIds: readonly string[]): Promise<Result<ReadonlyMap<string, PushPreferences>, AppError>>;

  /**
   * Saves the fields of `patch` and keeps the rest, in one statement (an upsert by user), so two
   * concurrent saves of different fields both stick. Revives a soft-deleted row. Returns the result.
   */
  update(userId: string, patch: PushPreferencesPatch, now: Date): Promise<Result<PushPreferences, AppError>>;
}

/**
 * D-189 — which of these people have a WebSocket open right now. A person with a live socket
 * sees the message (and the in-app badge) already, so no phone notification is sent to them.
 * Live means a heartbeat inside the presence window (D-10, D-181) — the same definition
 * everything else here uses, because a killed app's row lingers until `$disconnect` is noticed.
 * A failure to read is a failure, not "nobody is online": guessing offline would push to a
 * person looking at the screen, and guessing online would drop the push.
 */
export interface OnlineUsers {
  whoIsOnline(userIds: readonly string[]): Promise<Result<ReadonlySet<string>, AppError>>;
}

/**
 * What FCM (or its stand-in) made of one send:
 * - `sent`         delivered to FCM;
 * - `unregistered` the token is dead (uninstalled, expired, wrong project): retire it;
 * - `retry`        a transient failure (429, 5xx, network, our own token refresh): SQS retries;
 * - `rejected`     FCM refused this message for a reason a retry will not fix (bad payload,
 *                  missing permission). Logged, never retried, the device is kept;
 * - `skipped`      no credentials configured: nothing was attempted. Not a failure.
 */
export type PushOutcome = 'sent' | 'unregistered' | 'retry' | 'rejected' | 'skipped';

/** One notification to one FCM device. Never throws: a failure is an outcome. */
export interface PushSender {
  send(token: string, payload: PushPayload): Promise<PushOutcome>;
}

/**
 * D-191 — one notification to one Web Push subscription (the iPhone PWA, a desktop or Android
 * browser), the second provider beside FCM. Same outcomes, read from the push service's status:
 * 201 `sent`, 404/410 `unregistered`, 429/5xx/network `retry`, other 4xx `rejected`, no VAPID keys
 * `skipped`. Never throws.
 */
export interface WebPushSender {
  send(subscription: WebPushSubscription, payload: PushPayload): Promise<PushOutcome>;
}
