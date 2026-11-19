import type { ChatMessage } from './types';

/**
 * What a device acknowledges as delivered (FR-3.7, D-165) — the rules, pure.
 *
 * **Delivered means this device has the message stored**, not that it was on
 * screen and not that it arrived on a socket. So the ack follows a message
 * landing in the client's store from a push or a sync, and it is a high-water
 * mark exactly like a read: the highest `seq` held, never one call per message.
 */

/**
 * The mark to acknowledge for a set of messages that just arrived: the highest
 * `seq` among those **somebody else sent**, or `null` when there is none.
 *
 * The caller's own messages are left out: this device wrote them, so they are
 * not "delivered to" it, and the push that echoes a send would otherwise cost
 * one request per message sent. `sending` messages have no `seq` yet.
 */
export function highestIncomingSeq(messages: readonly ChatMessage[], callerId: string): number | null {
  let highest: number | null = null;
  for (const message of messages) {
    if (message.status !== 'sent' || message.senderId === callerId) continue;
    if (highest === null || message.seq > highest) highest = message.seq;
  }
  return highest;
}

/** Only forward: anything at or below what was already sent is a request that changes nothing. */
export function shouldAck(candidate: number | null, alreadySent: number): candidate is number {
  return candidate !== null && candidate > alreadySent;
}
