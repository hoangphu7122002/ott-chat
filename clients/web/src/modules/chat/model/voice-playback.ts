import type { ChatMessage, SentMessage } from './types';

/**
 * Which voice messages a person has listened to, and which one plays next
 * (FR-5.14, D-166). Pure: the storage and the audio element are elsewhere.
 *
 * **Why "played" is a set of message ids on this device.** There is no server
 * read state per attachment — `lastReadSeq` says a person has *seen* a message,
 * not that they pressed play on it — so the unplayed dot is a local fact, kept in
 * `localStorage` under one key. It is per browser, not per account: a second
 * device shows an already-heard message as new once. That is the price of not
 * adding a table for a dot.
 */

/** Newest entries win: a Set keeps insertion order, so the oldest are dropped first. */
export const PLAYED_MAX_ENTRIES = 1000;

/** `localStorage` value → set. Anything unparseable is an empty set, never a throw. */
export function parsePlayed(raw: string | null): ReadonlySet<string> {
  if (raw === null) return new Set();
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return new Set();
    return new Set((value as unknown[]).filter((item): item is string => typeof item === 'string'));
  } catch {
    return new Set();
  }
}

export function serializePlayed(played: ReadonlySet<string>): string {
  return JSON.stringify([...played].slice(-PLAYED_MAX_ENTRIES));
}

/** `played` plus `id` — the same set when it already holds it, so a subscriber is not woken for nothing. */
export function markPlayed(played: ReadonlySet<string>, id: string): ReadonlySet<string> {
  if (played.has(id)) return played;
  const next = new Set(played);
  next.add(id);
  while (next.size > PLAYED_MAX_ENTRIES) {
    const oldest = next.values().next().value;
    if (oldest === undefined) break;
    next.delete(oldest);
  }
  return next;
}

/**
 * The dot beside the time: only on a message someone **else** sent (your own
 * voice was never news to you), only until it has been played, and never on
 * one that is gone or still on its way.
 */
export function showUnplayedDot(message: ChatMessage, selfId: string | null, played: ReadonlySet<string>) {
  return (
    message.status === 'sent' &&
    message.retractedAt === undefined &&
    message.kind === 'audio' &&
    message.senderId !== selfId &&
    !played.has(message.id)
  );
}

const isPlayableVoice = (message: ChatMessage): message is SentMessage =>
  message.status === 'sent' &&
  message.kind === 'audio' &&
  message.retractedAt === undefined &&
  message.media !== undefined;

/**
 * The message to play when `currentId` ends — or `null`, which ends the chain.
 *
 * The chain runs only while the very next message is a **standing voice message
 * from the same sender that has not been played**. A text, a photo, a system
 * line, another person's voice message, a retracted one or one already heard
 * all stop it: autoplay is a convenience for "someone sent me three in a row",
 * and must never start audio the person did not ask for or replay what they
 * have heard. `messages` is the thread in order (by `seq`).
 */
export function nextUnplayedFromSameSender(
  messages: readonly ChatMessage[],
  currentId: string,
  played: ReadonlySet<string>,
): SentMessage | null {
  const index = messages.findIndex((message) => message.status === 'sent' && message.id === currentId);
  if (index === -1) return null;
  const current = messages[index];
  const next = messages[index + 1];
  if (current === undefined || next === undefined) return null;
  if (!isPlayableVoice(next) || next.senderId !== current.senderId) return null;
  return played.has(next.id) ? null : next;
}
