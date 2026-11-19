import type { ApiResult } from '@web/api';
import { highestIncomingSeq, shouldAck } from '@web/modules/chat/model/delivery-ack';
import type { ChatMessage } from '@web/modules/chat/model/types';

/** Batches acknowledgements: one request per conversation per window, however many messages landed. */
export const DELIVERY_ACK_DEBOUNCE_MS = 300;

export interface DeliveryAcker {
  /**
   * A message reached this device's store (a push, a sync). Safe to call for
   * every one: coalescing and the forward-only check are in here, which is the
   * point of the module — a caller cannot forget them.
   */
  note(conversationId: string, messages: readonly ChatMessage[]): void;
  /** Cancels what is waiting. Sign-out: a late ack must not carry the previous user's identity. */
  stop(): void;
}

/**
 * Delivery acknowledgements (FR-3.7, D-165) — the I/O half; the rules are in
 * `model/delivery-ack.ts`.
 *
 * **A window, not a debounce**: the first `note` opens a window of
 * `DELIVERY_ACK_DEBOUNCE_MS` and every later one lands in the same flush. A
 * trailing debounce would be starved by a conversation that never goes quiet
 * for 300 ms, and the sender would sit on "Sent" for as long as the chat is busy.
 * At the end of the window, one request per conversation carries the highest
 * `seq` noted, **and only if it is above what this session already sent**.
 *
 * **Failures are forgotten, not retried on a timer**: the mark is optimistic
 * while the request is in flight (so a slow network cannot queue an identical
 * second one behind it) and is rolled back on failure, so the next message that
 * lands re-sends it. The server is idempotent and monotonic, so a repeat is
 * free, and a missed ack costs the sender a tick until the next message — never
 * a wrong one. Nothing is persisted: after a reload the first push or sync
 * re-acknowledges, and the server replies with no event if nothing moved.
 */
export function createDeliveryAcker(
  send: (conversationId: string, seq: number) => Promise<ApiResult<void>>,
  callerId: string,
  debounceMs: number = DELIVERY_ACK_DEBOUNCE_MS,
): DeliveryAcker {
  const sentUpTo = new Map<string, number>();
  const pending = new Map<string, number>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const flush = () => {
    timer = null;
    if (stopped) return;
    const batch = [...pending];
    pending.clear();
    for (const [conversationId, seq] of batch) {
      const before = sentUpTo.get(conversationId) ?? 0;
      if (!shouldAck(seq, before)) continue;
      sentUpTo.set(conversationId, seq);
      void send(conversationId, seq).then(
        (result) => {
          if (!result.ok && sentUpTo.get(conversationId) === seq) sentUpTo.set(conversationId, before);
        },
        () => {
          if (sentUpTo.get(conversationId) === seq) sentUpTo.set(conversationId, before);
        },
      );
    }
  };

  return {
    note: (conversationId, messages) => {
      if (stopped) return;
      const candidate = highestIncomingSeq(messages, callerId);
      if (!shouldAck(candidate, sentUpTo.get(conversationId) ?? 0)) return;
      pending.set(conversationId, Math.max(pending.get(conversationId) ?? 0, candidate));
      timer ??= setTimeout(flush, debounceMs);
    },
    stop: () => {
      stopped = true;
      pending.clear();
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}

/**
 * The session's one acker, set by the socket that owns the session's lifetime
 * (`useChatSocket`) — module scope for the same reason `activeSocket` is: a
 * sync running outside any component needs to reach it, and no render should be
 * able to create a second one. `null` when signed out.
 */
let activeAcker: DeliveryAcker | null = null;

export function setActiveDeliveryAcker(acker: DeliveryAcker | null): void {
  activeAcker = acker;
}

/** Tell the session's acker that these messages are now stored on this device. A no-op when there is none. */
export function noteStoredMessages(conversationId: string, messages: readonly ChatMessage[]): void {
  activeAcker?.note(conversationId, messages);
}
