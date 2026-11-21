import { err, ok, unavailable, type AppError, type Result } from '@ott/kernel';
import type { NotificationPush, PushPayload } from '@notification/domain/push-message.js';
import {
  wantsPush,
  type PushPreferences,
  type PushPreferenceType,
} from '@notification/domain/push-preferences.js';
import {
  PUSH_HANDLER_NAME,
  type Clock,
  type Device,
  type DeviceRepository,
  type EventStore,
  type OnlineUsers,
  type PreferenceRepository,
  type PushOutcome,
  type PushSender,
  type WebPushSender,
} from './ports.js';

export interface DeliverPushPorts {
  readonly events: EventStore;
  readonly devices: DeviceRepository;
  readonly online: OnlineUsers;
  readonly preferences: PreferenceRepository;
  /** FCM, for the Android app (D-189). */
  readonly sender: PushSender;
  /** Web Push, for browsers and the iPhone PWA (D-191). */
  readonly webPush: WebPushSender;
  readonly clock: Clock;
}

/** One way a person may be told about one thing: the preference that switches it, and how to word it. */
export interface PushChoice {
  readonly type: PushPreferenceType;
  readonly build: (preferences: PushPreferences) => NotificationPush;
}

/**
 * What to tell one person. `choices` are in order of preference: the first the person has switched on
 * is sent, and if none is, they get nothing. A mentioned person in a conversation they have not muted
 * has `[mention, message]`, so someone who turned mentions off but not messages still hears of it.
 */
export interface PushIntent {
  readonly userId: string;
  readonly choices: readonly PushChoice[];
}

/** Devices sent to at once: a person has a few, a group of 50 has a few dozen; this bounds the burst, not the total. */
const SEND_CONCURRENCY = 10;

/**
 * FR-8.5, FR-8.6, FR-8.7, D-189, D-191, D-193 — the one pipeline every kind of phone notification
 * goes through (a message, a mention, a reaction, a friend request, being added to a group): for each
 * intent, skip anyone **with an open socket** (they see it already), pick the first choice their
 * preferences allow, and send one notification per live device, whichever provider it is on.
 *
 * Runs under its own `(eventId, PUSH_HANDLER_NAME)` key, in a different order from D-56's
 * insert-before-act:
 *
 *   has → send → claim.
 *
 * Claiming first would make a 429 from FCM unretryable (SQS redelivers, the claim says "duplicate",
 * the push is silently lost). Sending first makes the worst case a **duplicate** push after a crash
 * between send and claim, and the notification's `tag` collapses a duplicate into the one already on
 * screen (FCM `tag`, the service worker's `tag`, Web Push `Topic`).
 *
 * What fails the record, and what does not:
 * - the presence, preference or device read failing — retried: guessing would push to someone looking
 *   at the screen, send what they switched off, or drop the push;
 * - a send that came back `retry` (429, 5xx, network) — retried, and the claim is withheld;
 * - a dead token (`unregistered`) — the device is retired and the record carries on;
 * - a refusal (`rejected`) or no credentials (`skipped`) — neither is retried: a retry cannot fix
 *   them, and "FCM is not configured yet" must not park every message in the DLQ.
 * One bad token never fails the others: every device is attempted before the verdict.
 *
 * Every notification is **visible** (a title and a body, never a data-only message): FCM demotes
 * high-priority messages that show nothing, and Safari revokes a push subscription that does.
 */
export async function deliverPush(
  ports: DeliverPushPorts,
  eventId: string,
  intents: readonly PushIntent[],
): Promise<Result<void, AppError>> {
  const unique = [...new Map(intents.map((intent) => [intent.userId, intent])).values()];
  if (unique.length === 0) return ok(undefined); // also every pre-D-189 event: no audience, no push.

  const done = await ports.events.has(eventId, PUSH_HANDLER_NAME);
  if (!done.ok) return done;
  if (done.value) return ok(undefined);

  const online = await ports.online.whoIsOnline(unique.map((intent) => intent.userId));
  if (!online.ok) return online;
  const offline = unique.filter((intent) => !online.value.has(intent.userId));

  if (offline.length > 0) {
    const preferences = await ports.preferences.forUsers(offline.map((intent) => intent.userId));
    if (!preferences.ok) return preferences;

    // Who gets what: the first choice they want, worded with their preferences (hide-content).
    const payloads = new Map<string, PushPayload>();
    for (const intent of offline) {
      const prefs = preferences.value.get(intent.userId);
      if (prefs === undefined) continue;
      const choice = intent.choices.find((c) => wantsPush(prefs, c.type));
      if (choice !== undefined) payloads.set(intent.userId, choice.build(prefs));
    }

    if (payloads.size > 0) {
      const devices = await ports.devices.activeForUsers([...payloads.keys()]);
      if (!devices.ok) return devices;

      const outcomes = await sendAll(
        devices.value.flatMap((device) => {
          const payload = payloads.get(device.userId);
          return payload === undefined
            ? []
            : [{ token: device.token, send: () => sendTo(ports, device, payload) }];
        }),
      );
      const dead = outcomes.filter((o) => o.outcome === 'unregistered').map((o) => o.token);
      if (dead.length > 0) {
        const retired = await ports.devices.retire(dead, ports.clock.now());
        if (!retired.ok) return retired;
      }
      const retrying = outcomes.filter((o) => o.outcome === 'retry').length;
      if (retrying > 0) return err(unavailable(`push to ${retrying} device(s) failed transiently`));
    }
  }

  const claimed = await ports.events.claim(eventId, PUSH_HANDLER_NAME);
  return claimed.ok ? ok(undefined) : claimed;
}

/** One device, by its provider. A Web Push row without its subscription is unusable: report it dead so it is retired. */
function sendTo(ports: DeliverPushPorts, device: Device, payload: PushPayload): Promise<PushOutcome> {
  if (device.provider === 'webpush') {
    return device.webPush === null
      ? Promise.resolve('unregistered')
      : ports.webPush.send(device.webPush, payload);
  }
  return ports.sender.send(device.token, payload);
}

async function sendAll(
  targets: readonly { token: string; send: () => Promise<PushOutcome> }[],
): Promise<{ token: string; outcome: PushOutcome }[]> {
  const results: { token: string; outcome: PushOutcome }[] = [];
  for (let i = 0; i < targets.length; i += SEND_CONCURRENCY) {
    const batch = targets.slice(i, i + SEND_CONCURRENCY);
    results.push(
      ...(await Promise.all(
        batch.map(async ({ token, send }) => {
          try {
            return { token, outcome: await send() };
          } catch {
            // A sender must not throw; if one does, it is a transient fault and the record is retried.
            return { token, outcome: 'retry' as const };
          }
        }),
      )),
    );
  }
  return results;
}
