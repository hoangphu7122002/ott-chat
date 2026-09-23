import type { ChatMessage } from './types';

/**
 * The one function that decides what a conversation's message list contains
 * (ADR-007 §1, §2). Three sources feed it — a history page, an optimistic send,
 * and a server response — so there is exactly one answer to "what is the message
 * list right now" instead of three components each guessing.
 *
 * Precondition: a `sending` message for a given `clientMsgId` is only ever
 * merged in *before* the matching `sent` one has landed — every call site
 * today (`useSendMessage`) only draws the optimistic copy once, on the first
 * attempt or a retry after a failure, never after its own ack already arrived.
 * If that ever changes (release #4's socket re-announcing a send in flight,
 * say), a `sending` message merged in *after* its `sent` counterpart would
 * sit under a different key and render twice — `dropSendingCopy` only runs
 * the other direction, sent-clears-sending, on purpose (a `sent` message is
 * authoritative; a `sending` one merged in later never should be).
 */
export function merge(current: readonly ChatMessage[], incoming: readonly ChatMessage[]): ChatMessage[] {
  const byKey = new Map<string, ChatMessage>();
  for (const message of current) byKey.set(key(message), message);

  for (const message of incoming) {
    // A sent message replaces the sending copy that shares its clientMsgId —
    // the ack for a first send or a resend both land here (FR-3.8) — and
    // overwriting the same key below is what keeps a duplicate arrival (HTTP
    // response, then later the socket) down to one copy.
    if (message.status === 'sent') dropSendingCopy(byKey, message.clientMsgId);
    byKey.set(key(message), message);
  }

  return [...byKey.values()].sort(compare);
}

/** A message's identity: a sent message by its server id, a sending one by the clientMsgId nothing else has yet. */
function key(message: ChatMessage): string {
  return message.status === 'sent' ? `sent:${message.id}` : `sending:${message.clientMsgId}`;
}

function dropSendingCopy(byKey: Map<string, ChatMessage>, clientMsgId: string): void {
  for (const [existingKey, existing] of byKey) {
    if (existing.status === 'sending' && existing.clientMsgId === clientMsgId) {
      byKey.delete(existingKey);
    }
  }
}

function compare(a: ChatMessage, b: ChatMessage): number {
  // A sending message has no seq yet, so it sorts after every message that
  // does — the only place it can go until the server assigns one (FR-3.3).
  if (a.status === 'sent' && b.status === 'sent') return a.seq - b.seq;
  if (a.status === 'sent') return -1;
  if (b.status === 'sent') return 1;
  return a.createdAt.localeCompare(b.createdAt);
}
