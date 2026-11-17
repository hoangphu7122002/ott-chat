import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthContext } from '@web/modules/auth';
import { onChatFrame, sendChatFrame } from '@web/modules/chat/hooks/useChatSocket';

/**
 * D-11: **max 1 event per 3 s**. The server enforces this too — a rate limit
 * only the client applies is not a rate limit — but sending frames the server
 * will drop is pure waste, so the browser holds the same interval.
 */
const MIN_INTERVAL_MS = 3_000;

/**
 * How long a received indicator stays up without a refresh. FR-3.5: it "clears
 * after 3 s". This was 5 s — a margin added in the code, never recorded in
 * `docs/decisions.md` — and is now the requirement's 3 s. Cost: the sender
 * emits at most one frame per `MIN_INTERVAL_MS` (also 3 s), so a steady typist
 * can show a brief gap between frames; the requirement and D-11's rate limit
 * together leave no slack for both.
 */
const EXPIRY_MS = 3_000;

export interface UseTyping {
  /** Call on every keystroke. The interval guard is in here, not in the caller. */
  readonly onKeystroke: () => void;
  /** Who is currently typing in this conversation, excluding you. */
  readonly typists: readonly string[];
}

/**
 * Typing indicators (FR-3.5) — release #7, T6.
 *
 * D-11 constrains this before a line of it is written: **max 1 event per 3 s ·
 * never stored · never on the bus · disabled in groups of 10 or more.** Typing
 * is the highest-frequency signal in any chat system and the only one that can
 * inflate the API Gateway bill on its own — a frame per keystroke at 40 words
 * per minute in a group of twenty is thousands of messages an hour for
 * something nobody reads.
 *
 * **Never stored, and that includes here.** Received indicators live in this
 * hook's state and expire on a timer. Nothing is persisted, nothing is
 * refetched on mount: a typing indicator that survives a reload is a bug, and
 * the same reasoning that keeps it off the event bus keeps it out of any
 * store.
 *
 * The group cap is not checked here. It is the server's, because the client
 * does not reliably know the group size and a rule enforced only where it can
 * be edited is not enforced.
 */
export function useTyping(conversationId: string | null): UseTyping {
  const auth = useAuthContext();
  const myUserId = auth.status === 'signedIn' ? auth.user.id : null;

  const [typists, setTypists] = useState<readonly string[]>([]);
  const lastSentAt = useRef(0);
  const expiries = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const onKeystroke = useCallback(() => {
    if (conversationId === null) return;
    const now = Date.now();
    if (now - lastSentAt.current < MIN_INTERVAL_MS) return;
    lastSentAt.current = now;
    // No `userId`: the server takes it from the authenticated connection, and
    // a field it must ignore would be worse than one that is not sent.
    sendChatFrame({ type: 'typing', conversationId });
  }, [conversationId]);

  useEffect(() => {
    lastSentAt.current = 0;
    setTypists([]);
    return () => {
      for (const timer of expiries.current.values()) clearTimeout(timer);
      expiries.current.clear();
    };
  }, [conversationId]);

  useEffect(() => {
    if (conversationId === null) return;

    return onChatFrame((frame) => {
      if (frame.type !== 'typing') return;
      if (frame.conversationId !== conversationId) return;
      if (frame.userId === myUserId) return; // the server does not echo, but belt and braces

      const userId = frame.userId;
      setTypists((current) => (current.includes(userId) ? current : [...current, userId]));

      // Each frame restarts that person's expiry: a steady typist stays up,
      // one who stopped drops off ~3s later without anyone sending a "stopped"
      // frame — which would double the traffic D-11 exists to bound.
      const existing = expiries.current.get(userId);
      if (existing !== undefined) clearTimeout(existing);
      expiries.current.set(
        userId,
        setTimeout(() => {
          expiries.current.delete(userId);
          setTypists((current) => current.filter((id) => id !== userId));
        }, EXPIRY_MS),
      );
    });
  }, [conversationId, myUserId]);

  return { onKeystroke, typists };
}
