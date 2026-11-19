import { useCallback, useEffect, useRef, useState } from 'react';
import type { MemberDto } from '@chat/contract/api/member';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { highestVisibleSeq, ownReadSeq, shouldSendRead } from '@web/modules/chat/model/read-position';
import type { ChatMessage } from '@web/modules/chat/model/types';
import { useReadStateStore } from '@web/stores/readStateStore';

/** A stable identity, so a selector returning "no members yet" does not re-render forever. */
const EMPTY: readonly MemberDto[] = [];

/** One request per scroll pause, not one per message. */
const DEBOUNCE_MS = 800;

export interface UseReadReceipts {
  /**
   * Call with whatever is currently on screen. Safe to call on every scroll
   * event — the debounce and the high-water check are in here, which is the
   * point of the hook: a caller cannot forget them.
   */
  readonly reportVisible: (visible: readonly ChatMessage[]) => void;
  /** Everyone in the conversation, with how far each has read. Drives "seen by N". */
  readonly members: readonly MemberDto[];
  /**
   * Everyone who has left it, names only (T10's `MemberPageDto.formerMembers`).
   * Never counted and never a reader — it exists so a message from somebody who
   * has since left still resolves to a name rather than to a UUID.
   */
  readonly formerMembers: readonly MemberDto[];
  /**
   * True only after a fresh `listMembers` response for the current
   * `conversationId` has succeeded. Gates initial unread snapshot and
   * `reportVisible` so stale cached store rows cannot race ahead of the server.
   */
  readonly membersReady: boolean;
}

/**
 * Read receipts (FR-3.7, FR-9.2) — release #7, T4.
 *
 * This is the first feature where the **client** generates meaningful write
 * load: a read receipt is a write, and scrolling produces them continuously.
 * Three things keep that in hand, and all three live here rather than in a
 * component that might forget one:
 *
 * 1. **Debounced** — one call per scroll pause.
 * 2. **Highest `seq` only** — never one call per message. The mark is a
 *    high-water mark, so the messages below it are implied.
 * 3. **Only when it moves forward** — scrolling back up over what was already
 *    read sends nothing at all.
 *
 * The server enforces monotonicity too (`greatest()` in SQL), so none of this
 * is load-bearing for correctness — it is load-bearing for the bill.
 *
 * **Reconnect**: members are refetched, which is how the caller's own mark
 * comes back rather than being assumed to be where this tab left it (FR-3.6).
 */
export function useReadReceipts(
  conversationId: string | null,
  callerId: string,
  /**
   * False for a thread the caller has left (D-163): the roster and the read
   * mark are live-membership only, so both calls would be refused. Nothing is
   * requested, `membersReady` stays false and `reportVisible` is a no-op. Turning
   * it back on (re-added) fetches the roster at once.
   */
  enabled = true,
): UseReadReceipts {
  const chatService = useChatService();
  const setMembers = useReadStateStore((state) => state.setMembers);
  const members = useReadStateStore((state) =>
    conversationId === null ? EMPTY : (state.membersByConversation[conversationId] ?? EMPTY),
  );
  const formerMembers = useReadStateStore((state) =>
    conversationId === null ? EMPTY : (state.formerMembersByConversation[conversationId] ?? EMPTY),
  );

  const [readyConversationId, setReadyConversationId] = useState<string | null>(null);
  const membersReady = conversationId !== null && readyConversationId === conversationId;

  // Not state: changing it must never re-render, and a stale closure reading
  // it would re-send a mark that has already gone.
  const sentUpTo = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<number | null>(null);
  const epochRef = useRef(0);

  const refreshMembers = useCallback(
    async (expectedEpoch?: number) => {
      if (conversationId === null || !enabled) return;
      const result = await chatService.listMembers(conversationId);
      if (expectedEpoch !== undefined && epochRef.current !== expectedEpoch) return;
      if (!result.ok) return;
      // Both lists off the one response — no second request. `items` is still
      // the only thing anything counts; `formerMembers` is names for history.
      setMembers(conversationId, result.value.items, result.value.formerMembers);
      // FR-3.6: take the server's word for our own mark, rather than assuming
      // the gap while this tab was away was empty.
      sentUpTo.current = Math.max(sentUpTo.current, ownReadSeq(result.value.items, callerId));
      setReadyConversationId(conversationId);
    },
    [chatService, conversationId, callerId, setMembers, enabled],
  );

  useEffect(() => {
    const epoch = ++epochRef.current;
    sentUpTo.current = 0;
    pending.current = null;
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    setReadyConversationId(null);

    if (conversationId === null || !enabled) {
      return () => {
        epochRef.current += 1;
      };
    }

    void refreshMembers(epoch);

    return () => {
      epochRef.current += 1;
      if (timer.current !== null) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      pending.current = null;
    };
  }, [conversationId, enabled, refreshMembers]);

  const reportVisible = useCallback(
    (visible: readonly ChatMessage[]) => {
      if (!enabled || conversationId === null || readyConversationId !== conversationId) return;

      const candidate = highestVisibleSeq(visible);
      if (!shouldSendRead(candidate, sentUpTo.current)) return;

      // Keep the newest candidate and restart the clock: a scroll that is
      // still moving should produce one request when it stops, not one per
      // frame it passed through.
      pending.current = candidate;
      if (timer.current !== null) clearTimeout(timer.current);

      const scheduledEpoch = epochRef.current;
      timer.current = setTimeout(() => {
        timer.current = null;
        if (epochRef.current !== scheduledEpoch) return;
        const seq = pending.current;
        pending.current = null;
        if (!shouldSendRead(seq, sentUpTo.current)) return;

        // Optimistic, like every other write in this client: the frame — or
        // here, the next members read — reconciles. Marking it sent before
        // the call returns is also what stops a slow network from queueing a
        // second identical request behind the first.
        sentUpTo.current = seq;
        void chatService.markRead(conversationId, seq).then((result) => {
          if (epochRef.current !== scheduledEpoch) return;
          if (!result.ok) {
            // Let a later scroll retry it. The mark is monotonic server-side,
            // so a re-send of the same seq is free.
            sentUpTo.current = Math.min(sentUpTo.current, seq - 1);
            return;
          }
          void refreshMembers(scheduledEpoch);
        });
      }, DEBOUNCE_MS);
    },
    [chatService, conversationId, enabled, readyConversationId, refreshMembers],
  );

  return { reportVisible, members, formerMembers, membersReady };
}
