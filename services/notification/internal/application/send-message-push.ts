import { err, ok, unavailable, type AppError, type Result } from '@ott/kernel';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import { buildMessagePush, type PushPayload } from '@notification/domain/push-message.js';
import {
  PUSH_HANDLER_NAME,
  type Device,
  type DeviceRepository,
  type EventStore,
  type OnlineUsers,
  type PushOutcome,
  type PushSender,
  type WebPushSender,
  type Clock,
} from './ports.js';

export interface SendMessagePushPorts {
  readonly events: EventStore;
  readonly devices: DeviceRepository;
  readonly online: OnlineUsers;
  /** FCM, for the Android app (D-189). */
  readonly sender: PushSender;
  /** Web Push, for browsers and the iPhone PWA (D-191). */
  readonly webPush: WebPushSender;
  readonly clock: Clock;
}

/** Devices sent to at once: a person has a few, a group of 50 has a few dozen; this bounds the burst, not the total. */
const SEND_CONCURRENCY = 10;

/**
 * FR-8.5, FR-8.6, D-189, D-191 — the phone-notification channel of `MessageSent`: for each person chat says
 * may be notified (`pushAudienceIds`: not the sender, not muted, no block) **who has no open
 * socket**, one notification per live device, whichever provider it is on (FCM or Web Push). A person with a socket open already sees the
 * message, so they get none. A person with no device registered costs one lookup.
 *
 * It runs beside `handleMessageSent` (the in-app record), not inside it, under its own
 * `(eventId, PUSH_HANDLER_NAME)` key, in a different order from D-56's insert-before-act:
 *
 *   has → send → claim.
 *
 * Claiming first would make a 429 from FCM unretryable (SQS redelivers, the claim says
 * "duplicate", the push is silently lost). Sending first makes the worst case a **duplicate**
 * push after a crash between send and claim, and the notification's `tag` (the conversation)
 * collapses a duplicate into the one already on screen.
 *
 * What fails the record, and what does not:
 * - the presence read, or the device read, failing — retried: guessing would push to someone
 *   looking at the screen or drop the push;
 * - a send that came back `retry` (429, 5xx, network) — retried, and the claim is withheld;
 * - a dead token (`unregistered`) — the device is retired and the record carries on;
 * - a refusal (`rejected`) or no credentials (`skipped`) — neither is retried: a retry cannot fix
 *   them, and "FCM is not configured yet" must not park every message in the DLQ.
 * One bad token never fails the others: every device is attempted before the verdict.
 */
export async function sendMessagePush(
  ports: SendMessagePushPorts,
  event: MessageSentEvent,
): Promise<Result<void, AppError>> {
  if (event.kind === 'system') return ok(undefined); // D-121: nobody is told about a group change.

  const audience = [...new Set(event.pushAudienceIds ?? [])].filter((id) => id !== event.senderId);
  if (audience.length === 0) return ok(undefined); // also every pre-D-189 event: no audience, no push.

  const done = await ports.events.has(event.eventId, PUSH_HANDLER_NAME);
  if (!done.ok) return done;
  if (done.value) return ok(undefined);

  const online = await ports.online.whoIsOnline(audience);
  if (!online.ok) return online;
  const offline = audience.filter((id) => !online.value.has(id));

  if (offline.length > 0) {
    const devices = await ports.devices.activeForUsers(offline);
    if (!devices.ok) return devices;

    const payload = buildMessagePush({
      senderName: event.senderName,
      preview: event.preview,
      conversationId: event.conversationId,
      messageId: event.messageId,
      showPreview: true,
    });

    const outcomes = await sendAll(
      devices.value.map((device) => ({
        token: device.token,
        send: () => sendTo(ports, device, payload),
      })),
    );
    const dead = outcomes.filter((o) => o.outcome === 'unregistered').map((o) => o.token);
    if (dead.length > 0) {
      const retired = await ports.devices.retire(dead, ports.clock.now());
      if (!retired.ok) return retired;
    }
    const retrying = outcomes.filter((o) => o.outcome === 'retry').length;
    if (retrying > 0) return err(unavailable(`push to ${retrying} device(s) failed transiently`));
  }

  const claimed = await ports.events.claim(event.eventId, PUSH_HANDLER_NAME);
  return claimed.ok ? ok(undefined) : claimed;
}

/** One device, by its provider. A Web Push row without its subscription is unusable: report it dead so it is retired. */
function sendTo(ports: SendMessagePushPorts, device: Device, payload: PushPayload): Promise<PushOutcome> {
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
