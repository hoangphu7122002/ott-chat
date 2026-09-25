import type { ChatMessage } from './types';

/**
 * The one function that decides what a conversation's message list contains
 * (ADR-007 §1, §2). Three sources feed it — a history page, an optimistic send,
 * and a server response — so there is exactly one answer to "what is the message
 * list right now" instead of three components each guessing.
 *
 * Release #4 decision: a `sending` message merged in *after* its `sent`
 * counterpart used to sit under a different key and render twice — the socket
 * can re-announce a send that is still in flight, arriving after the HTTP
 * response already resolved it (see `merge.test.ts`, "resend after ack"). Fixed
 * here, in `merge`, rather than by having the socket path avoid producing a
 * `sending` frame for a `clientMsgId` it already knows about: `merge` is the
 * one function every source of a message goes through, so guarding the
 * invariant here holds for every caller, present or future, not just today's
 * socket client.
 */
export function merge(current: readonly ChatMessage[], incoming: readonly ChatMessage[]): ChatMessage[] {
  const byKey = new Map<string, ChatMessage>();
  for (const message of current) byKey.set(key(message), message);

  for (const message of incoming) {
    if (message.status === 'sent') {
      // A sent message replaces the sending copy that shares its clientMsgId —
      // the ack for a first send or a resend both land here (FR-3.8) — and
      // overwriting the same key below is what keeps a duplicate arrival (HTTP
      // response, then later the socket) down to one copy.
      dropSendingCopy(byKey, message.clientMsgId);
    } else if (hasSentCopy(byKey, message.clientMsgId)) {
      // The other direction: a `sending` frame arriving for a clientMsgId that
      // already has a `sent` entry is stale — the ack landed first, and a
      // `sent` message is authoritative — so it is dropped rather than added
      // under its own key, which is what used to render the message twice.
      continue;
    }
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

function hasSentCopy(byKey: Map<string, ChatMessage>, clientMsgId: string): boolean {
  for (const existing of byKey.values()) {
    if (existing.status === 'sent' && existing.clientMsgId === clientMsgId) return true;
  }
  return false;
}

function compare(a: ChatMessage, b: ChatMessage): number {
  // A sending message has no seq yet, so it sorts after every message that
  // does — the only place it can go until the server assigns one (FR-3.3).
  if (a.status === 'sent' && b.status === 'sent') return a.seq - b.seq;
  if (a.status === 'sent') return -1;
  if (b.status === 'sent') return 1;
  return a.createdAt.localeCompare(b.createdAt);
}
