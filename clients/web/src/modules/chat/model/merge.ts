import type { ChatMessage } from './types';

/**
 * The one function that decides what a conversation's message list contains
 * (ADR-007 §1, §2). Three sources feed it — a history page, an optimistic send,
 * and a server response — so there is exactly one answer to "what is the message
 * list right now" instead of three components each guessing.
 */
export function merge(current: readonly ChatMessage[], incoming: readonly ChatMessage[]): ChatMessage[] {
  const byKey = new Map<string, ChatMessage>();
  for (const message of current) byKey.set(key(message), message);

  for (const message of incoming) {
    // A sent message replaces the pending copy that shares its clientMsgId —
    // the ack for a first send or a resend both land here (FR-3.8) — and
    // overwriting the same key below is what keeps a duplicate arrival (HTTP
    // response, then later the socket) down to one copy.
    if (message.status === 'sent') dropPendingCopy(byKey, message.clientMsgId);
    byKey.set(key(message), message);
  }

  return [...byKey.values()].sort(compare);
}

/** A message's identity: a sent message by its server id, a pending one by the clientMsgId nothing else has yet. */
function key(message: ChatMessage): string {
  return message.status === 'sent' ? `sent:${message.id}` : `pending:${message.clientMsgId}`;
}

function dropPendingCopy(byKey: Map<string, ChatMessage>, clientMsgId: string): void {
  for (const [existingKey, existing] of byKey) {
    if (existing.status === 'pending' && existing.clientMsgId === clientMsgId) {
      byKey.delete(existingKey);
    }
  }
}

function compare(a: ChatMessage, b: ChatMessage): number {
  // A pending message has no seq yet, so it sorts after every message that
  // does — the only place it can go until the server assigns one (FR-3.3).
  if (a.status === 'sent' && b.status === 'sent') return a.seq - b.seq;
  if (a.status === 'sent') return -1;
  if (b.status === 'sent') return 1;
  return a.createdAt.localeCompare(b.createdAt);
}
